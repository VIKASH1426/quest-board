// Talks to the real MCP server through an in-memory "pipe", exactly as Claude would over stdio.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { createServer } from "../src/mcp/server";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;

let store: QuestStore;

async function connect(scope?: number) {
  const server = createServer(store, scope);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = r.content[0].text;
    return { isError: !!r.isError, text, data: r.isError ? undefined : JSON.parse(text) };
  };
  return { client, call };
}

beforeEach(() => { store = new QuestStore(openDb(":memory:")); });

describe("task-board MCP", () => {
  it("exposes the 8 quest tools (plus the map tools, tested in map-mcp.test.ts)", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => !n.startsWith("map_")).sort();
    expect(names).toEqual(["add_log", "assign_quest", "complete_quest", "create_quest", "get_quest", "list_quests", "request_approval", "update_quest"]);
  });

  it("creates and lists quests", async () => {
    const { call } = await connect();
    const created = await call("create_quest", { title: "Fix the typo", repo_path: SANDBOX_REPO });
    expect(created.data).toMatchObject({ id: 1, status: "notice_board" });
    const listed = await call("list_quests", {});
    expect(listed.data.map((q: { title: string }) => q.title)).toEqual(["Fix the typo"]);
  });

  it("rejects invalid input with a readable error (zod)", async () => {
    const { call } = await connect();
    const r = await call("create_quest", { title: "", repo_path: SANDBOX_REPO });
    expect(r.isError).toBe(true);
  });

  it("rejects invalid status transitions", async () => {
    const { call } = await connect();
    await call("create_quest", { title: "q", repo_path: SANDBOX_REPO });
    const r = await call("update_quest", { id: 1, status: "trial" });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/Cannot move/);
  });

  it("the brain can never mark a quest completed", async () => {
    const { call } = await connect();
    await call("create_quest", { title: "q", repo_path: SANDBOX_REPO });
    expect((await call("update_quest", { id: 1, status: "completed" })).text).toMatch(/Only Vikash/);
  });

  it("a scoped run can only touch its own quest and sub-quests", async () => {
    store.createQuest({ title: "mine", repo_path: SANDBOX_REPO });
    store.createQuest({ title: "other", repo_path: SANDBOX_REPO });
    const { call } = await connect(1);
    expect((await call("add_log", { quest_id: 2, agent: "brain", type: "plan", summary: "x" })).text).toMatch(/only change quest 1/);
    const sub = await call("create_quest", { title: "sub", repo_path: SANDBOX_REPO });
    expect(sub.data.parent_id).toBe(1);
    expect((await call("add_log", { quest_id: sub.data.id, agent: "brain", type: "plan", summary: "ok" })).isError).toBe(false);
  });

  it("request_approval moves the quest to awaiting_seal", async () => {
    const { call } = await connect();
    await call("create_quest", { title: "q", repo_path: SANDBOX_REPO });
    await call("update_quest", { id: 1, status: "war_room" });
    const a = await call("request_approval", { quest_id: 1, kind: "plan", details: "Step 1: quick-fixer" });
    expect(a.data.status).toBe("pending");
    expect((await call("get_quest", { id: 1 })).data.quest.status).toBe("awaiting_seal");
  });
});
