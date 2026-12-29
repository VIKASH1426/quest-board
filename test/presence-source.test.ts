import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { readEventsAfter, readRoster, readSnapshot, readWorld } from "../src/presence/source";
import { orders, reduceAll } from "../src/presence/reducer";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
const dir = mkdtempSync(path.join(os.tmpdir(), "legion-"));
process.env.QUEST_STATE_FILE = path.join(dir, "runner-state.json");
const writeRunner = (heartbeat: string, running: { questId: number; mode: string; since: string }[]) =>
  writeFileSync(process.env.QUEST_STATE_FILE!, JSON.stringify({ heartbeat, running }));

let store: QuestStore;
beforeEach(() => {
  store = new QuestStore(openDb(":memory:"));
  writeRunner(new Date(0).toISOString(), []);
});

/** A quest that's being executed, with a subagent's real-looking log lines. */
function busyQuest() {
  const q = store.createQuest({ title: "Add median", repo_path: SANDBOX_REPO });
  store.updateQuest(q.id, { status: "war_room" });
  store.requestApproval(q.id, "plan", "1. Edit C:\\Users\\me\\secret-plan.ts");
  store.updateQuest(q.id, { status: "ready" });
  store.updateQuest(q.id, { status: "on_quest" }, "runner");
  store.addEvent(q.id, { agent: "brain", type: "delegate", summary: "→ implementer: Add median() to src/math.ts" });
  store.addEvent(q.id, { agent: "implementer", type: "tool_call", summary: "Edit C:\\Users\\me\\Projects\\quest-sandbox\\src\\math.ts" });
  store.addEvent(q.id, { agent: "brain", type: "result", summary: "est. cost: claude-sonnet-5-5", cost_usd_est: 0.25 });
  return q;
}

describe("presence source (read-only)", () => {
  it("the snapshot is cleaned: no paths, no plan text, no cost lines", () => {
    busyQuest();
    const snap = readSnapshot(store);
    const text = JSON.stringify(snap.events);
    expect(text).not.toMatch(/Users|secret-plan/);
    expect(text).toContain("Edit math.ts");
    expect(text).not.toContain("est. cost");
    expect(snap.lastId).toBeGreaterThan(0);
    expect(snap.world.quests[0]).toMatchObject({ title: "Add median", status: "on_quest", spent: 0.25 });
  });

  it("running quests count only while the runner's heartbeat is fresh", () => {
    const q = busyQuest();
    expect(readWorld(store).running).toEqual([]);
    writeRunner(new Date().toISOString(), [{ questId: q.id, mode: "execute", since: new Date().toISOString() }]);
    expect(readWorld(store).running.map((r) => r.questId)).toEqual([q.id]);
  });

  it("only pending approvals are sent", () => {
    const q = store.createQuest({ title: "x", repo_path: SANDBOX_REPO });
    store.updateQuest(q.id, { status: "war_room" });
    store.requestApproval(q.id, "plan", "plan");
    expect(readWorld(store).approvals).toEqual([{ id: 1, quest_id: q.id, kind: "plan" }]);
  });

  it("events after an id; lastId moves past dropped lines", () => {
    const q = busyQuest();
    const { lastId } = readSnapshot(store);
    store.addEvent(q.id, { agent: "brain", type: "result", summary: "est. cost: claude-haiku-5-5", cost_usd_est: 0.01 });
    const a = readEventsAfter(store, lastId);
    expect(a.events).toEqual([]);
    expect(a.lastId).toBe(lastId + 1);
    store.addEvent(q.id, { agent: "implementer", type: "result", summary: "completed: RESULT: PASS\nfull report with C:\\paths" });
    expect(readEventsAfter(store, a.lastId).events.map((e) => e.summary)).toEqual(["completed: RESULT: PASS"]);
  });

  it("a snapshot rebuilds the scene through the reducer", () => {
    const q = busyQuest();
    writeRunner(new Date().toISOString(), [{ questId: q.id, mode: "execute", since: new Date().toISOString() }]);
    const snap = readSnapshot(store);
    const s = reduceAll([{ kind: "events", events: snap.events }, { kind: "world", world: snap.world }]);
    expect(s.posts.map((p) => [p.agent, p.state, p.activity?.text])).toEqual([["implementer", "working", "editing math.ts"]]);
    expect(orders(s)[0].chip).toBe("Working");
  });

  it("the roster comes from agents/*.md plus the brain", () => {
    const r = readRoster();
    expect(r).toMatchObject({ brain: "sonnet", "quick-fixer": "haiku", implementer: "sonnet", planner: "opus" });
  });
});
