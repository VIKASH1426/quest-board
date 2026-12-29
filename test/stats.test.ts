import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { type AgentStats, guildReport, partyStats, weekWindow } from "../src/store/stats";
import { badgesFor, levelFor, xpFor } from "../src/store/xp";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
let store: QuestStore;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); });

const ALL = { from: "0000", to: "9999" };
const quest = (title: string, difficulty: "bronze" | "silver" | "gold") =>
  store.createQuest({ title, repo_path: SANDBOX_REPO, difficulty });
const ev = (id: number, agent: string, type: Parameters<QuestStore["addEvent"]>[1]["type"], summary: string, extra: { cost_usd_est?: number; duration_ms?: number } = {}) =>
  store.addEvent(id, { agent, type, summary, ...extra });

function seed() {
  // Quest A: bronze, routed correctly to quick-fixer, one review loop, completed.
  const a = quest("A", "bronze");
  ev(a.id, "brain", "delegate", "→ quick-fixer: fix typo");
  ev(a.id, "quick-fixer", "tool_call", "Edit src/a.ts");
  ev(a.id, "quick-fixer", "error", "Denied: Bash (not on this run's allowed list)");
  ev(a.id, "quick-fixer", "result", "completed: done");
  ev(a.id, "brain", "delegate", "→ reviewer: review");
  ev(a.id, "brain", "delegate", "→ reviewer: review again");
  ev(a.id, "brain", "result", "Run ended: success. 5 turns", { duration_ms: 120_000 });
  ev(a.id, "brain", "result", "est. cost: claude-haiku-5-5", { cost_usd_est: 0.01 });
  ev(a.id, "brain", "result", "est. cost: claude-sonnet-5-5", { cost_usd_est: 0.2 });
  ev(a.id, "vikash", "status_change", "trial → completed");
  // Quest B: silver, but routed to quick-fixer (misrouted), fallen. Old-style total cost.
  const b = quest("B", "silver");
  ev(b.id, "brain", "delegate", "→ quick-fixer: do it");
  ev(b.id, "brain", "result", "Run ended: error. 3 turns", { duration_ms: 60_000, cost_usd_est: 0.05 });
  ev(b.id, "runner", "status_change", "on_quest → fallen");
  return { a, b };
}

describe("partyStats", () => {
  it("counts per agent straight from events", () => {
    seed();
    const s = Object.fromEntries(partyStats(store.db, ALL).map((p) => [p.agent, p]));
    expect(s["quick-fixer"]).toMatchObject({ delegations: 2, actions: 1, denials: 1, reports: 1, quests: 2, reviewLoops: 1 });
    expect(s.reviewer).toMatchObject({ delegations: 2, quests: 1, reviewLoops: 0 });
    expect(s.implementer).toMatchObject({ delegations: 0, quests: 0 });
  });
});

describe("guildReport", () => {
  it("summarises the week", () => {
    const { a, b } = seed();
    const r = guildReport(store.db, ALL);
    expect(r.completed).toEqual([{ id: a.id, title: "A" }]);
    expect(r.fallen).toEqual([{ id: b.id, title: "B" }]);
    expect(r.timeByDifficulty).toEqual([
      { difficulty: "bronze", quests: 1, avgMinutes: 2 },
      { difficulty: "silver", quests: 1, avgMinutes: 1 },
    ]);
    expect(r.misrouted).toEqual([{ id: b.id, title: "B", difficulty: "silver", expected: "implementer", routedTo: ["quick-fixer"] }]);
    expect(r.costByClass).toEqual({ Scout: 0.01, Knight: 0.2, Archmage: 0, Unattributed: 0.05 });
    expect(r.totalCost).toBeCloseTo(0.26);
    expect(r.reviewLoopsByAgent["quick-fixer"]).toBe(1);
  });

  it("a Silver specialist (e.g. refactor-cleaner) isn't misrouted, but on Bronze it is", () => {
    const s = quest("S", "silver");
    ev(s.id, "brain", "delegate", "→ refactor-cleaner: remove unused exports");
    const b = quest("Bz", "bronze");
    ev(b.id, "brain", "delegate", "→ code-simplifier: tidy one function");
    const r = guildReport(store.db, ALL);
    expect(r.misrouted).toEqual([{ id: b.id, title: "Bz", difficulty: "bronze", expected: "quick-fixer", routedTo: ["code-simplifier"] }]);
    expect(partyStats(store.db, ALL).find((p) => p.agent === "refactor-cleaner")).toMatchObject({ delegations: 1, quests: 1 });
  });

  it("the scribe (Haiku) fits a docs quest at Bronze or Silver, but not Gold", () => {
    for (const d of ["bronze", "silver", "gold"] as const) {
      const q = quest(`docs-${d}`, d);
      ev(q.id, "brain", "delegate", "→ scribe: write the project docs");
    }
    expect(guildReport(store.db, ALL).misrouted.map((m) => m.title)).toEqual(["docs-gold"]);
  });

  it("only counts events inside the window", () => {
    seed();
    const r = guildReport(store.db, { from: "2000-01-01", to: "2000-01-08" });
    expect(r).toMatchObject({ completed: [], fallen: [], misrouted: [], totalCost: 0 });
  });
});

describe("weekWindow", () => {
  it("runs Monday to Monday", () => {
    const w = weekWindow(0, new Date(2026, 10, 26, 15)); // Thu 26 Nov 2026
    expect(new Date(w.from).getDay()).toBe(1);
    expect(new Date(w.from).getDate()).toBe(23);
    expect(new Date(w.to).getDate()).toBe(30);
  });
});

describe("cost report (step 13.6)", () => {
  const tok = (id: number, model: string, c: number, t: { in: number; out: number; cacheRead: number; cacheWrite: number }) =>
    store.addEvent(id, { agent: "brain", type: "result", summary: `est. cost: ${model}`, cost_usd_est: c, tokens: t });

  it("cost per difficulty, per finished quest, wasted usage and cache hit rate", () => {
    seed(); // A: bronze, completed, $0.21 (no tokens). B: silver, fallen, $0.05.
    // C: gold. Plan run torn up ($0.30), re-plan ($0.20), a crashed run retried ($0.10), then passes the Trial ($0.40).
    const c = quest("C", "gold");
    const t = { in: 100, out: 10, cacheRead: 800, cacheWrite: 100 };
    ev(c.id, "brain", "result", "Run ended: success. 3 turns");
    tok(c.id, "claude-sonnet-5-5", 0.3, t);
    ev(c.id, "vikash", "approval", "Torn (denied): plan: too big");
    ev(c.id, "brain", "result", "Run ended: success. 2 turns");
    tok(c.id, "claude-sonnet-5-5", 0.2, t);
    ev(c.id, "vikash", "approval", "Sealed (approved): plan");
    ev(c.id, "brain", "result", "Run ended: error_during_execution. 1 turns");
    tok(c.id, "claude-haiku-5-5", 0.1, t);
    ev(c.id, "runner", "error", "Run ended without completing the quest (exit 1). Retrying once.");
    ev(c.id, "brain", "result", "Run ended: success. 9 turns");
    tok(c.id, "claude-sonnet-5-5", 0.4, t);
    ev(c.id, "brain", "result", "Trial complete. Awaiting your merge.");

    const k = guildReport(store.db, ALL).costs;
    expect(k.byDifficulty.bronze).toBeCloseTo(0.21);
    expect(k.byDifficulty.silver).toBeCloseTo(0.05);
    expect(k.byDifficulty.gold).toBeCloseTo(1.0);
    expect(k.finished.quests).toBe(2); // A (merged) and C (Trial complete)
    expect(k.finished.perQuest).toBeCloseTo((0.21 + 1.0) / 2);
    expect(k.wasted.fallen).toBeCloseTo(0.05);
    expect(k.wasted.rejectedPlans).toBeCloseTo(0.3);
    expect(k.wasted.retried).toBeCloseTo(0.1);
    expect(k.wasted.total).toBeCloseTo(0.45);
    expect(k.cache).toEqual({ read: 3200, input: 4000, hitRate: 0.8 });
  });

  it("no token data → no cache hit rate", () => {
    seed();
    expect(guildReport(store.db, ALL).costs.cache.hitRate).toBeNull();
  });
});

describe("XP and badges (18.4)", () => {
  it("finished quests per agent come from 'Trial complete' or a merge", () => {
    seed(); // A completed (quick-fixer, reviewer, brain); B fell
    const by = Object.fromEntries(partyStats(store.db, ALL).map((p) => [p.agent, p.finishedQuests]));
    expect(by).toMatchObject({ "quick-fixer": 1, reviewer: 1, brain: 1, implementer: 0 });
  });

  it("XP follows the listed rules, never below 0; levels every 100", () => {
    const st = (o: Partial<AgentStats>): AgentStats => ({ agent: "quick-fixer", delegations: 0, actions: 0, denials: 0, reports: 0, quests: 0, reviewLoops: 0, finishedQuests: 0, ...o });
    expect(xpFor(st({ finishedQuests: 3, reports: 4, reviewLoops: 1, denials: 2 }))).toBe(60 + 20 - 5 - 2);
    expect(xpFor(st({ agent: "brain", finishedQuests: 1 }), 10)).toBe(20 + 20);
    expect(xpFor(st({ denials: 50 }))).toBe(0);
    expect([levelFor(0), levelFor(99), levelFor(100), levelFor(250)]).toEqual([1, 1, 2, 3]);
  });

  it("badges", () => {
    const st = (o: Partial<AgentStats>): AgentStats => ({ agent: "reviewer", delegations: 0, actions: 0, denials: 0, reports: 0, quests: 0, reviewLoops: 0, finishedQuests: 0, ...o });
    expect(badgesFor(st({})).map((b) => b.id)).toEqual([]);
    expect(badgesFor(st({ finishedQuests: 3, actions: 12 })).map((b) => b.id)).toEqual(["first", "clean", "by-the-book"]);
    expect(badgesFor(st({ finishedQuests: 10, reviewLoops: 2, actions: 100, denials: 1 })).map((b) => b.id)).toEqual(["first", "veteran", "busy"]);
  });
});
