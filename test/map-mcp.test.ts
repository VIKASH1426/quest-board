// Map tools over MCP (step 21.3): who sees which tools, drafts only, and scoping to one project.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { createServer } from "../src/mcp/server";
import { openDb } from "../src/store/db";
import { ProjectMap } from "../src/store/map";
import { QuestStore } from "../src/store/store";

const OTHER = path.join(path.dirname(SANDBOX_REPO), "other-app");
process.env.QUEST_REPO_ALLOWLIST = `${SANDBOX_REPO};${OTHER}`;

let store: QuestStore;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); });

async function connect(scopeQuest?: number, pmProject?: string) {
  const server = createServer(store, scopeQuest, pmProject);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(b), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { isError: !!r.isError, text: r.content[0].text, data: r.isError ? undefined : JSON.parse(r.content[0].text) };
  };
  const tools = async () => (await client.listTools()).tools.map((t) => t.name).sort();
  return { call, tools };
}

describe("map tools over MCP", () => {
  it("a PM run sees only map tools; a brain run sees quest tools plus map_get and map_flag", async () => {
    const pm = await connect(undefined, SANDBOX_REPO);
    expect(await pm.tools()).toEqual(["map_add_decision", "map_add_flow", "map_add_quest", "map_check_result", "map_get",
      "map_link", "map_propose_fix", "map_remove_item", "map_unlink", "map_update_item"]);
    const q = store.createQuest({ title: "q", repo_path: SANDBOX_REPO });
    const brain = await connect(q.id);
    const names = await brain.tools();
    expect(names.filter((n) => n.startsWith("map_"))).toEqual(["map_flag", "map_get"]);
    expect(names).toContain("complete_quest");
  });

  it("the PM drafts a map: a flow, a quest linked on creation, a decision; map_get shows refs and links", async () => {
    const { call } = await connect(undefined, SANDBOX_REPO);
    const flow = (await call("map_add_flow", { title: "Split a bill", why: "The point of the app", acceptance: "$100, 10%, 3 → 36.67/36.67/36.66" })).data;
    const d = (await call("map_add_decision", { title: "Cents as integers", why: "No float rounding errors" })).data;
    const q = await call("map_add_quest", { title: "Tip maths", why: "The split needs it", serves: [flow.id], uses: [d.id] });
    expect(q.isError).toBe(false);
    const missingWhy = await call("map_add_quest", { title: "No reason", why: "" });
    expect(missingWhy.isError).toBe(true);
    const bad = await call("map_add_quest", { title: "Bad link", why: "w", serves: [999] });
    expect(bad).toMatchObject({ isError: true, text: expect.stringMatching(/Map item 999 not found/) });
    const map = (await call("map_get", {})).data;
    expect(map.items.map((i: { ref: string; status: string }) => `${i.ref}:${i.status}`)).toEqual([`F${flow.id}:draft`, `D${d.id}:draft`, `Q${q.data.id}:draft`]);
    expect(map.links).toEqual([`Q${q.data.id} serves F${flow.id} (draft)`, `Q${q.data.id} uses D${d.id} (draft)`]);
    expect(map.drafts_waiting_for_vikash).toBe(5);
  });

  it("a PM run can't touch another project's map, and can't remove approved items", async () => {
    const other = new ProjectMap(store).addItem(OTHER, { kind: "flow", title: "Other", why: "w" });
    const { call } = await connect(undefined, SANDBOX_REPO);
    expect((await call("map_get", { project: OTHER })).text).toMatch(/may only use the map of/);
    expect((await call("map_update_item", { id: other.id, why: "hijack" })).text).toMatch(/may only use the map of/);
    expect((await call("map_add_flow", { project: OTHER, title: "x", why: "y" })).isError).toBe(true);

    const map = new ProjectMap(store);
    const f = map.addItem(SANDBOX_REPO, { kind: "flow", title: "F", why: "w", acceptance: "a" });
    const q = map.addItem(SANDBOX_REPO, { kind: "quest", title: "Q", why: "w" });
    map.link(q.id, f.id, "serves");
    map.approve(SANDBOX_REPO);
    expect((await call("map_remove_item", { id: f.id })).text).toMatch(/Only Vikash/);
    expect((await call("map_update_item", { id: q.id, title: "Rescoped" })).text).toMatch(/already quest #1/);
  });

  it("the brain reads its project's map and flags it, but only for its own quest", async () => {
    const map = new ProjectMap(store);
    const f = map.addItem(SANDBOX_REPO, { kind: "flow", title: "F", why: "w", acceptance: "a" });
    const qi = map.addItem(SANDBOX_REPO, { kind: "quest", title: "Q", why: "w" });
    map.link(qi.id, f.id, "serves");
    const { posted } = map.approve(SANDBOX_REPO);
    const otherQuest = store.createQuest({ title: "other", repo_path: SANDBOX_REPO });
    const { call } = await connect(posted[0].id);
    expect((await call("map_get", {})).data.next_quest).toMatchObject({ questId: posted[0].id });
    expect((await call("map_flag", { quest_id: otherQuest.id, text: "x" })).text).toMatch(/only flag quest 1/);
    expect((await call("map_flag", { quest_id: posted[0].id, text: "F can't work offline" })).isError).toBe(false);
    expect(map.messages(SANDBOX_REPO).at(-1)!.role).toBe("flag");
  });
});
