import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { QuestStore, validateToolRule } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;

let store: QuestStore;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); });

const newQuest = (title = "Fix the typo") => store.createQuest({ title, repo_path: SANDBOX_REPO });

describe("quests", () => {
  it("creates a quest on the Notice Board and logs it", () => {
    const q = newQuest();
    expect(q).toMatchObject({ id: 1, status: "notice_board", priority: 3, attempts: 0 });
    expect(store.listEvents(q.id)).toHaveLength(1);
  });

  it("refuses repos that are not on the allowlist", () => {
    expect(() => store.createQuest({ title: "x", repo_path: "C:\\Work\\company-repo" })).toThrow(/allowlist/);
  });

  it("matches the allowlist regardless of slashes and case", () => {
    expect(store.createQuest({ title: "x", repo_path: SANDBOX_REPO.toLowerCase().replaceAll("\\", "/") + "/" }).id).toBe(1);
  });

  it("lists by priority, then age, and filters by status", () => {
    newQuest("a");
    store.createQuest({ title: "urgent", repo_path: SANDBOX_REPO, priority: 1 });
    expect(store.listQuests().map((q) => q.title)).toEqual(["urgent", "a"]);
    expect(store.listQuests({ status: "war_room" })).toEqual([]);
  });

  it("allows valid transitions and logs them", () => {
    const q = newQuest();
    store.updateQuest(q.id, { status: "war_room" });
    const log = store.listEvents(q.id).map((e) => e.summary);
    expect(log).toContain("notice_board → war_room");
  });

  it("rejects invalid transitions with a helpful message", () => {
    const q = newQuest();
    expect(() => store.updateQuest(q.id, { status: "completed" })).toThrow(/Cannot move .* Allowed from "notice_board": war_room, fallen/);
    expect(store.getQuest(q.id).status).toBe("notice_board"); // nothing changed
  });

  it("masks secrets in descriptions and logs", () => {
    const q = store.createQuest({ title: "t", description: "token=supersecret123", repo_path: SANDBOX_REPO });
    expect(q.description).toBe("token=[masked]");
    store.addEvent(q.id, { agent: "brain", type: "tool_call", summary: "used ghp_abcdefghijklmnopqrstuvwxyz0123" });
    expect(store.listEvents(q.id).at(-1)!.summary).toBe("used [masked]");
  });

  it("refuses unknown fields (no SQL built from arbitrary keys)", () => {
    const q = newQuest();
    expect(() => store.updateQuest(q.id, { ["id = 99; --" as "title"]: "x" })).toThrow(/cannot be updated/);
  });

  it("supports sub-quests", () => {
    const parent = newQuest("big");
    const child = store.createQuest({ title: "part 1", repo_path: SANDBOX_REPO, parent_id: parent.id });
    expect(store.listQuests({ parent_id: parent.id }).map((q) => q.id)).toEqual([child.id]);
  });
});

describe("approvals", () => {
  const toWarRoom = () => { const q = newQuest(); store.updateQuest(q.id, { status: "war_room" }); return q; };

  it("a plan request stores the plan and moves to awaiting_seal", () => {
    const q = toWarRoom();
    const a = store.requestApproval(q.id, "plan", "1. quick-fixer fixes typo");
    expect(a).toMatchObject({ kind: "plan", status: "pending" });
    expect(store.getQuest(q.id)).toMatchObject({ status: "awaiting_seal", plan: "1. quick-fixer fixes typo" });
  });

  it("only one pending approval per quest", () => {
    const q = toWarRoom();
    store.requestApproval(q.id, "plan", "p");
    expect(() => store.requestApproval(q.id, "plan", "p2")).toThrow(/already has a pending/);
  });

  it("action requests need a narrow tool rule", () => {
    const q = toWarRoom();
    expect(() => store.requestApproval(q.id, "action", "install")).toThrow(/allowed_tool_rule/);
    expect(() => store.requestApproval(q.id, "action", "install", "Bash(npm install:*)")).toThrow(/wildcards/);
    expect(store.requestApproval(q.id, "action", "need zod", "Bash(npm install zod)").allowed_tool_rule).toBe("Bash(npm install zod)");
  });

  it("decisions are recorded once", () => {
    const q = toWarRoom();
    const a = store.requestApproval(q.id, "plan", "p");
    expect(store.decideApproval(a.id, false, "too broad")).toMatchObject({ status: "denied", reason: "too broad" });
    expect(() => store.decideApproval(a.id, true)).toThrow(/already denied/);
  });

  it("sealDecision moves the quest: plan approved → ready, plan rejected → war_room, action → ready", () => {
    const q1 = toWarRoom();
    store.sealDecision(store.requestApproval(q1.id, "plan", "p").id, true, undefined, "edited plan");
    expect(store.getQuest(q1.id)).toMatchObject({ status: "ready", plan: "edited plan" });

    const q2 = toWarRoom();
    store.sealDecision(store.requestApproval(q2.id, "plan", "p").id, false, "too big");
    expect(store.getQuest(q2.id).status).toBe("war_room");

    const q3 = toWarRoom();
    store.sealDecision(store.requestApproval(q3.id, "action", "x", "Bash(npm install zod)").id, false, "no new deps");
    expect(store.getQuest(q3.id).status).toBe("ready");
  });

  it.each(["Bash", "Bash()","Bash(*)", "Bash(rm -rf\n/)", "rm -rf /"])("rejects tool rule %j", (rule) => {
    expect(() => validateToolRule(rule)).toThrow();
  });
});

describe("complete_quest", () => {
  const onQuest = () => {
    const q = newQuest();
    for (const s of ["war_room", "awaiting_seal", "ready", "on_quest"] as const) store.updateQuest(q.id, { status: s });
    return q;
  };

  it("passed → Trial complete with report (not 'completed': merging is Vikash's call)", () => {
    const q = onQuest();
    expect(store.completeQuest(q.id, "QUEST REPORT ...", "passed")).toMatchObject({ status: "trial", report: "QUEST REPORT ..." });
  });

  it("needs_attention → awaiting_seal", () => {
    const q = onQuest();
    expect(store.completeQuest(q.id, "2 review loops used", "needs_attention").status).toBe("awaiting_seal");
  });
});
