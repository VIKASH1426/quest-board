// Step 17.1: queue order. Priority 1 runs first; War Room (planning) before Ready (execution).
import { beforeEach, describe, expect, it } from "vitest";
import { setPriorityAction } from "../src/actions";
import { SANDBOX_REPO } from "../src/config";
import { Runner } from "../src/runner/runner";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
let s: QuestStore;
beforeEach(() => { s = new QuestStore(openDb(":memory:")); });
const quest = (title: string, status: "war_room" | "ready" | "notice_board") => {
  const q = s.createQuest({ title, repo_path: SANDBOX_REPO });
  s.db.prepare("UPDATE quests SET status = ? WHERE id = ?").run(status, q.id);
  return q;
};

describe("queue order (17.1)", () => {
  it("the runner takes War Room before Ready, and priority (then age) within each", () => {
    const runner = new Runner(s);
    const readyOld = quest("ready, older", "ready");
    const readyUrgent = quest("ready, urgent", "ready");
    setPriorityAction(s, readyUrgent.id, 1);
    expect(runner.nextQuest()?.quest.id).toBe(readyUrgent.id);
    const plan = quest("planning", "war_room");
    expect(runner.nextQuest()).toMatchObject({ quest: { id: plan.id }, mode: "plan" });
    s.db.prepare("UPDATE quests SET status = 'fallen' WHERE id IN (?, ?)").run(plan.id, readyUrgent.id);
    expect(runner.nextQuest()?.quest.id).toBe(readyOld.id);
  });

  it("priority can be changed only while queued, 1-5, and the change is logged", () => {
    const q = quest("q", "notice_board");
    expect(setPriorityAction(s, q.id, 2).priority).toBe(2);
    expect(s.listEvents(q.id).at(-1)?.summary).toBe("Priority 3 → 2");
    expect(() => setPriorityAction(s, q.id, 9)).toThrow(/Priority must be 1/);
    s.db.prepare("UPDATE quests SET status = 'on_quest' WHERE id = ?").run(q.id);
    expect(() => setPriorityAction(s, q.id, 1)).toThrow(/waiting in the queue/);
  });
});
