import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { buildArgs } from "../src/runner/claude-args";
import { StreamParser } from "../src/runner/stream";
import { budgets, questBudget, runBudget } from "../src/store/budget";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";
import { SANDBOX_REPO } from "../src/config";

describe("budgets", () => {
  afterEach(() => { delete process.env.QUEST_BUDGET_SILVER; delete process.env.QUEST_BUDGET_PLAN; });

  it("defaults: Bronze $0.50, Silver $1.50, Gold $4, unknown/planning $0.75", () => {
    expect(budgets()).toEqual({ bronze: 0.5, silver: 1.5, gold: 4, plan: 0.75 });
    expect(questBudget(null)).toBe(0.75);
    expect(questBudget("gold", 2)).toBe(6);
  });

  it("env overrides, ignoring junk", () => {
    process.env.QUEST_BUDGET_SILVER = "2.5";
    process.env.QUEST_BUDGET_PLAN = "nope";
    expect(budgets()).toMatchObject({ silver: 2.5, plan: 0.75 });
  });

  it("each run gets the quest budget minus what's spent; planning is also capped at the planning budget", () => {
    expect(runBudget("execute", "silver", 0.4)).toBeCloseTo(1.1);
    expect(runBudget("plan", "gold", 0)).toBe(0.75);
    expect(runBudget("plan", "bronze", 0.4)).toBeCloseTo(0.1);
    expect(runBudget("execute", "bronze", 0.9)).toBe(0); // never negative
    expect(runBudget("execute", "bronze", 0.9, 0.5)).toBeCloseTo(0.1); // after "Raise budget"
  });
});

describe("--max-budget-usd", () => {
  const base = { mode: "plan" as const, questId: 1, mcpConfig: "m.json", agentsFile: "a.json" };
  it("is passed with 2 decimals when the runner gives a cap", () => {
    const args = buildArgs({ ...base, maxBudgetUsd: 0.384 });
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("0.38");
  });
  it("is left out when there's no cap", () => {
    expect(buildArgs(base)).not.toContain("--max-budget-usd");
  });
});

describe("a real budget stop (recorded fixture)", () => {
  it("parses as subtype error_max_budget_usd with its cost", () => {
    const p = new StreamParser();
    p.feed(readFileSync("test/fixtures/budget-result.json", "utf8").replace(/\s*\n\s*/g, " "));
    expect(p.summary).toMatchObject({ subtype: "error_max_budget_usd", isError: true, usageLimitHit: false });
    expect(p.summary.costUsdEst).toBeGreaterThan(0.001); // it overshot the $0.001 cap: a soft cap
  });
});

describe("raiseBudget", () => {
  it("schema v3 adds quests.budget_extra_usd (default 0)", () => {
    const s = new QuestStore(openDb(":memory:"));
    expect(s.db.pragma("user_version", { simple: true })).toBeGreaterThanOrEqual(3);
    expect(s.createQuest({ title: "t", repo_path: SANDBOX_REPO }).budget_extra_usd).toBe(0);
  });

  const setup = () => {
    const s = new QuestStore(openDb(":memory:"));
    const q = s.createQuest({ title: "t", repo_path: SANDBOX_REPO, difficulty: "bronze" });
    s.updateQuest(q.id, { status: "war_room" });
    s.addEvent(q.id, { agent: "brain", type: "result", summary: "est. cost: x", cost_usd_est: 0.6 });
    return { s, q };
  };

  it("adds one base budget and sends an unplanned quest back to the War Room", () => {
    const { s, q } = setup();
    s.updateQuest(q.id, { status: "awaiting_seal" });
    expect(s.budgetInfo(q.id)).toMatchObject({ total: 0.5, spent: 0.6, raiseBy: 0.5 });
    const after = s.raiseBudget(q.id);
    expect(after).toMatchObject({ status: "war_room", budget_extra_usd: 0.5 });
    expect(s.budgetInfo(q.id).total).toBe(1);
  });

  it("sends a quest with a sealed plan back to Ready", () => {
    const { s, q } = setup();
    const a = s.requestApproval(q.id, "plan", "the plan");
    s.sealDecision(a.id, true);
    s.updateQuest(q.id, { status: "awaiting_seal" }, "runner");
    expect(s.raiseBudget(q.id).status).toBe("ready");
  });

  it("refuses while a request is pending, or when the quest isn't waiting for Vikash", () => {
    const { s, q } = setup();
    expect(() => s.raiseBudget(q.id)).toThrow(/waiting for you/);
    s.requestApproval(q.id, "plan", "the plan");
    expect(() => s.raiseBudget(q.id)).toThrow(/pending request/);
  });
});
