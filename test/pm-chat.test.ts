// The PM chat (step 21.4), driven by the fake claude (test/fixtures/fake-claude.mjs, mode "pm"): no real usage.
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pmArgs, PM_CHAT_TOOLS } from "../src/pm/args";
import { type ChatEvent, chatStatus, pmTurn } from "../src/pm/chat";
import { writeState } from "../src/runner/state";
import { openDb } from "../src/store/db";
import { ProjectMap } from "../src/store/map";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-pm-test-"));
const repo = path.join(tmp, "tip-app");
const argsFile = path.join(tmp, "args.json");
const stdinFile = path.join(tmp, "stdin.txt");

beforeAll(() => {
  mkdirSync(repo);
  Object.assign(process.env, {
    QUEST_REPO_ALLOWLIST: repo,
    QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "runner-state.json"),
    QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
    FAKE_CLAUDE_MODE: "pm",
    FAKE_CLAUDE_ARGS_FILE: argsFile,
    FAKE_CLAUDE_STDIN_FILE: stdinFile,
    QUEST_DAILY_BUDGET: "5",
  });
});

let store: QuestStore;
let map: ProjectMap;
beforeEach(() => {
  store = new QuestStore(openDb(":memory:"));
  map = new ProjectMap(store);
  delete process.env.FAKE_CLAUDE_RESUME_FAILS;
  writeState({ dailyOverride: null });
});

const args = (): string[] => JSON.parse(readFileSync(argsFile, "utf8"));
const prompt = () => readFileSync(stdinFile, "utf8");
async function turn(text: string) {
  const events: ChatEvent[] = [];
  const message = await pmTurn(store, repo, text, (e) => events.push(e));
  return { message, events };
}

describe("PM chat", () => {
  it("first turn: streams the reply, shows what the PM does, saves both sides with cost and the session", async () => {
    const { message, events } = await turn("I want an app that splits a bill");
    expect(events.filter((e) => e.t === "delta").map((e) => (e as { text: string }).text).join("")).toBe("Who is it for?");
    expect(events.filter((e) => e.t === "activity").map((e) => (e as { text: string }).text)).toEqual(["drafting the map", "reading usecase.md"]);
    expect(events.some((e) => e.t === "map")).toBe(true);
    expect(events.at(-1)).toMatchObject({ t: "done" });
    expect(message).toMatchObject({ role: "pm", text: "Who is it for?", cost_usd_est: 0.04 });
    expect(map.messages(repo).map((m) => m.role)).toEqual(["vikash", "pm"]);
    expect(map.session(repo).session_id).toBe("fake-session-1");

    const a = args();
    expect(a).not.toContain("--resume");
    expect(a).toContain("--include-partial-messages");
    expect(a[a.indexOf("--max-budget-usd") + 1]).toBe("0.30");
    const deny = a.slice(a.indexOf("--disallowedTools") + 1, a.indexOf("--allowedTools"));
    expect(deny).toEqual(expect.arrayContaining(["Bash", "Edit", "Write", "Agent", "WebFetch", "Read(**/node_modules/**)", "Read(**/.env)", "Read(**/.env.*)"]));
    expect(a.slice(a.indexOf("--allowedTools") + 1)).toEqual(PM_CHAT_TOOLS);
    expect(prompt()).toMatch(/^Project folder: .*tip-app[\s\S]*Vikash says:\nI want an app that splits a bill$/);
    // The PM's MCP server is scoped to this project's map.
    const mcp = JSON.parse(readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8"));
    expect(mcp.mcpServers["task-board"].env.QUEST_PM_PROJECT).toBe(repo);
    // The tsx loader is a real file URL (import.meta.resolve isn't available in the bundled Next server).
    expect(existsSync(fileURLToPath(mcp.mcpServers["task-board"].args[1]))).toBe(true);
    // Today's spend includes the reply.
    expect(store.spentSince(new Date(0))).toBeCloseTo(0.04);
  });

  it("next turns resume the session and carry board updates (a flag from the brain) since the PM last spoke", async () => {
    await turn("hello");
    map.addMessage(repo, "flag", "Quest #3: the tip can't be negative");
    await turn("what do you think?");
    expect(args()).toEqual(expect.arrayContaining(["--resume", "fake-session-1"]));
    expect(prompt()).toBe("Board updates since your last reply:\n- [flag] Quest #3: the tip can't be negative\n\nVikash says:\nwhat do you think?");
  });

  it("a session that can't be resumed starts fresh with a recap instead of failing", async () => {
    await turn("first message");
    process.env.FAKE_CLAUDE_RESUME_FAILS = "1";
    const { message, events } = await turn("second message");
    expect(message.role).toBe("pm");
    expect(events.some((e) => e.t === "activity" && /fresh session/.test(e.text))).toBe(true);
    expect(args()).not.toContain("--resume");
    expect(prompt()).toMatch(/Your earlier conversation[\s\S]*Vikash: first message[\s\S]*You: Who is it for\?/);
  });

  it("refuses (saving and spending nothing) an empty message, a repo off the allowlist, or a used-up daily budget", async () => {
    await expect(pmTurn(store, repo, "   ", () => {})).rejects.toThrow(/Write a message/);
    await expect(pmTurn(store, "C:\\nowhere", "hi", () => {})).rejects.toThrow(/not on the allowlist/);
    map.addMessage(repo, "pm", "(an expensive earlier reply)", 6);
    await expect(pmTurn(store, repo, "hi", () => {})).rejects.toThrow(/Today's budget is used up/);
    expect(map.messages(repo).map((m) => m.role)).toEqual(["pm"]);
    // "Resume now" on the board overrides the daily budget for today, here too.
    writeState({ dailyOverride: new Date().toLocaleDateString("en-CA") });
    await expect(turn("hi")).resolves.toBeTruthy();
  });

  it("warns when the chat sat idle over an hour (the next reply re-reads the conversation)", async () => {
    await turn("hi");
    expect(chatStatus(map, repo)).toMatchObject({ idleOverHour: false, hasSession: true, running: false });
    store.db.prepare("UPDATE pm_sessions SET last_activity = ?").run(new Date(Date.now() - 61 * 60_000).toISOString());
    expect(chatStatus(map, repo).idleOverHour).toBe(true);
  });

  it("check runs may run the project's tests (not any Bash), and get browser tools only for a web app", () => {
    const a = pmArgs({ kind: "check", mcpConfig: "m.json", maxBudgetUsd: 0.75, browser: true });
    const allow = a.slice(a.indexOf("--allowedTools") + 1);
    expect(allow).toEqual(expect.arrayContaining(["Bash(npm test)", "mcp__task-board__map_check_result", "mcp__task-board__map_propose_fix", "mcp__playwright__browser_snapshot"]));
    expect(allow).not.toContain("mcp__task-board__map_add_quest");
    expect(a).not.toContain("--include-partial-messages");
    expect(a.slice(a.indexOf("--disallowedTools") + 1, a.indexOf("--allowedTools"))).not.toContain("Bash");
  });
});
