// Party stats and the weekly Guild report. Every number is computed from the `events` table
// (plus each quest's difficulty/title), so the report can always be checked against raw SQL.
import type Database from "better-sqlite3";
import { COST_PREFIX, RUN_ENDED_PREFIX } from "../runner/constants";
import { AGENTS, type Difficulty } from "./types";

export const PARTY_AGENTS = AGENTS;
/** Silver specialists: Sonnet agents that implement one kind of Silver quest (cleanup, speed, E2E tests). */
const SPECIALISTS = ["code-simplifier", "refactor-cleaner", "performance-optimizer", "e2e-runner", "scribe"];
const IMPLEMENTERS = ["quick-fixer", "implementer", ...SPECIALISTS] as const;
/** What the routing rules expect to implement each difficulty ("brain" = no implementing subagent). */
const EXPECTED: Record<Difficulty, string> = { bronze: "quick-fixer", silver: "implementer", gold: "brain" };
/** Agents that may also implement a difficulty without counting as misrouted. */
const ALSO_OK: Record<Difficulty, string[]> = { bronze: ["scribe"], silver: SPECIALISTS, gold: [] };

export type ClassName = "Scout" | "Knight" | "Archmage" | "Unattributed";
export function classOfModel(model: string): ClassName {
  if (/haiku/i.test(model)) return "Scout";
  if (/sonnet/i.test(model)) return "Knight";
  if (/opus/i.test(model)) return "Archmage";
  return "Unattributed";
}

export interface Window { from: string; to: string } // ISO timestamps, [from, to)
const ALL_TIME: Window = { from: "0000", to: "9999" };

export interface AgentStats {
  agent: string;
  delegations: number; // times the brain handed this agent work
  actions: number; // tool calls made by this agent
  denials: number; // tool calls blocked by the allowed list
  reports: number; // finished reports (subagent results)
  quests: number; // distinct quests this agent appeared in
  reviewLoops: number; // review loops on quests this agent implemented
  finishedQuests: number; // quests it worked on that passed the Trial or were merged (step 18.4)
}

/** "→ quick-fixer: …" → "quick-fixer" */
const delegateTarget = (summary: string) => /^→ ([\w-]+):/.exec(summary)?.[1] ?? null;

function delegationsByQuest(db: Database.Database, w: Window) {
  const rows = db.prepare(
    "SELECT quest_id, summary FROM events WHERE type = 'delegate' AND ts >= ? AND ts < ?",
  ).all(w.from, w.to) as { quest_id: number; summary: string }[];
  const map = new Map<number, string[]>();
  for (const r of rows) {
    const t = delegateTarget(r.summary);
    if (t) map.set(r.quest_id, [...(map.get(r.quest_id) ?? []), t]);
  }
  return map;
}

/** Review loops per quest = reviewer delegations − 1 (the first review isn't a loop). */
function reviewLoopsByQuest(delegations: Map<number, string[]>) {
  return new Map([...delegations].map(([q, ts]) => [q, Math.max(0, ts.filter((t) => t === "reviewer").length - 1)]));
}

export function partyStats(db: Database.Database, w: Window = ALL_TIME): AgentStats[] {
  const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  const dels = delegationsByQuest(db, w);
  const loops = reviewLoopsByQuest(dels);
  // Finished = passed the Trial ("Trial complete") or merged (→ completed), at any time.
  const finished = new Set((db.prepare(
    "SELECT DISTINCT quest_id FROM events WHERE (type = 'result' AND summary LIKE ?) OR (type = 'status_change' AND summary LIKE '%→ completed')",
  ).all(`${FINISHED_RESULT}%`) as { quest_id: number }[]).map((r) => r.quest_id));

  return PARTY_AGENTS.map((agent) => {
    const questsIn = new Set<number>(
      (db.prepare("SELECT DISTINCT quest_id FROM events WHERE agent = ? AND ts >= ? AND ts < ?").all(agent, w.from, w.to) as { quest_id: number }[]).map((r) => r.quest_id),
    );
    for (const [q, targets] of dels) if (targets.includes(agent)) questsIn.add(q);

    // Review loops are credited to whoever implemented the quest (the brain, if no implementer was used).
    let reviewLoops = 0;
    for (const [q, n] of loops) {
      const impl = (dels.get(q) ?? []).filter((t) => (IMPLEMENTERS as readonly string[]).includes(t));
      if (impl.length ? impl.includes(agent) : agent === "brain") reviewLoops += n;
    }

    return {
      agent,
      delegations: [...dels.values()].flat().filter((t) => t === agent).length,
      actions: count("SELECT COUNT(*) n FROM events WHERE agent = ? AND type = 'tool_call' AND ts >= ? AND ts < ?", agent, w.from, w.to),
      denials: count("SELECT COUNT(*) n FROM events WHERE agent = ? AND type = 'error' AND summary LIKE 'Denied:%' AND ts >= ? AND ts < ?", agent, w.from, w.to),
      reports: agent === "brain" ? 0 : count("SELECT COUNT(*) n FROM events WHERE agent = ? AND type = 'result' AND ts >= ? AND ts < ?", agent, w.from, w.to),
      quests: questsIn.size,
      reviewLoops,
      finishedQuests: [...questsIn].filter((q) => finished.has(q)).length,
    };
  });
}

export interface GuildReport {
  window: Window;
  completed: { id: number; title: string }[];
  fallen: { id: number; title: string }[];
  timeByDifficulty: { difficulty: Difficulty | "unranked"; quests: number; avgMinutes: number }[];
  reviewLoopsByAgent: Record<string, number>;
  misrouted: { id: number; title: string; difficulty: Difficulty; expected: string; routedTo: string[] }[];
  costByClass: Record<ClassName, number>;
  totalCost: number;
  costs: CostReport;
}

/** Step 13.6. Each definition is repeated as raw SQL in scripts/check-stats.ts. */
export interface CostReport {
  /** est. cost in the window, by the quest's difficulty. */
  byDifficulty: Record<Difficulty | "unranked", number>;
  /** Quests finished in the window (passed the Trial, or merged), with their whole cost (all runs, any week). */
  finished: { quests: number; cost: number; perQuest: number | null };
  /**
   * Usage that bought nothing: all cost of quests that fell in the window, plus (for other quests) the run
   * before each "Retrying once" and each planning run whose plan Vikash tore up. A run is counted once.
   */
  wasted: { fallen: number; retried: number; rejectedPlans: number; total: number };
  /** Cache hit rate = cache-read tokens / all input tokens (fresh + cache read + cache write). Null without token data. */
  cache: { read: number; input: number; hitRate: number | null };
}

export const FINISHED_RESULT = "Trial complete"; // complete_quest(passed) logs "Trial complete. Awaiting your merge."
export const RETRY_MARK = "Retrying once."; // runner: "<reason>. Retrying once."
export const TORN_PLAN = "Torn (denied): plan";

function costReport(db: Database.Database, w: Window): CostReport {
  const ids = (sql: string, ...a: unknown[]) => (db.prepare(sql).all(...a) as { quest_id: number }[]).map((r) => r.quest_id);
  const costOf = (questIds: number[]) => questIds.reduce(
    (sum, id) => sum + (db.prepare("SELECT COALESCE(SUM(cost_usd_est), 0) s FROM events WHERE quest_id = ?").get(id) as { s: number }).s, 0);

  const byDifficulty: CostReport["byDifficulty"] = { bronze: 0, silver: 0, gold: 0, unranked: 0 };
  for (const r of db.prepare(
    `SELECT q.difficulty d, SUM(e.cost_usd_est) c FROM events e JOIN quests q ON q.id = e.quest_id
     WHERE e.cost_usd_est IS NOT NULL AND e.ts >= ? AND e.ts < ? GROUP BY q.difficulty`,
  ).all(w.from, w.to) as { d: Difficulty | null; c: number }[]) byDifficulty[r.d ?? "unranked"] += r.c;

  const finishedIds = ids(
    `SELECT DISTINCT quest_id FROM events WHERE ts >= ? AND ts < ?
     AND ((type = 'result' AND summary LIKE ?) OR (type = 'status_change' AND summary LIKE '%→ completed'))`,
    w.from, w.to, `${FINISHED_RESULT}%`,
  );
  const finishedCost = costOf(finishedIds);

  const fallenIds = ids("SELECT DISTINCT quest_id FROM events WHERE type = 'status_change' AND summary LIKE '%→ fallen' AND ts >= ? AND ts < ?", w.from, w.to);
  const fallen = costOf(fallenIds);
  // Walk each other quest's log: `cur` = cost of the latest run (its "Run ended" line plus the per-model lines after it).
  let retried = 0, rejectedPlans = 0;
  const marked = ids(
    "SELECT DISTINCT quest_id FROM events WHERE ts >= ? AND ts < ? AND (summary LIKE ? OR summary LIKE ?)",
    w.from, w.to, `%${RETRY_MARK}`, `${TORN_PLAN}%`,
  ).filter((id) => !fallenIds.includes(id));
  for (const id of marked) {
    let cur = 0;
    for (const e of db.prepare("SELECT ts, summary, cost_usd_est c FROM events WHERE quest_id = ? ORDER BY id").all(id) as { ts: string; summary: string; c: number | null }[]) {
      if (e.summary.startsWith(RUN_ENDED_PREFIX)) cur = e.c ?? 0;
      else if (e.summary.startsWith(COST_PREFIX)) cur += e.c ?? 0;
      const inWindow = e.ts >= w.from && e.ts < w.to;
      if (inWindow && e.summary.endsWith(RETRY_MARK)) { retried += cur; cur = 0; }
      if (inWindow && e.summary.startsWith(TORN_PLAN)) { rejectedPlans += cur; cur = 0; }
    }
  }

  const t = db.prepare(
    `SELECT COALESCE(SUM(tokens_cache_read), 0) r,
            COALESCE(SUM(COALESCE(tokens_in, 0) + COALESCE(tokens_cache_read, 0) + COALESCE(tokens_cache_write, 0)), 0) i
     FROM events WHERE tokens_in IS NOT NULL AND ts >= ? AND ts < ?`,
  ).get(w.from, w.to) as { r: number; i: number };

  return {
    byDifficulty,
    finished: { quests: finishedIds.length, cost: finishedCost, perQuest: finishedIds.length ? finishedCost / finishedIds.length : null },
    wasted: { fallen, retried, rejectedPlans, total: fallen + retried + rejectedPlans },
    cache: { read: t.r, input: t.i, hitRate: t.i ? t.r / t.i : null },
  };
}

export function guildReport(db: Database.Database, w: Window): GuildReport {
  const questsWhere = (suffix: string) => db.prepare(
    `SELECT DISTINCT q.id, q.title FROM events e JOIN quests q ON q.id = e.quest_id
     WHERE e.type = 'status_change' AND e.summary LIKE ? AND e.ts >= ? AND e.ts < ? ORDER BY q.id`,
  ).all(`%→ ${suffix}`, w.from, w.to) as { id: number; title: string }[];

  // Active time per quest = sum of its runs' durations ("Run ended" lines).
  const runs = db.prepare(
    `SELECT e.quest_id, q.difficulty, SUM(e.duration_ms) ms FROM events e JOIN quests q ON q.id = e.quest_id
     WHERE e.summary LIKE ? AND e.duration_ms IS NOT NULL AND e.ts >= ? AND e.ts < ? GROUP BY e.quest_id`,
  ).all(`${RUN_ENDED_PREFIX}%`, w.from, w.to) as { quest_id: number; difficulty: Difficulty | null; ms: number }[];
  const byDiff = new Map<string, number[]>();
  for (const r of runs) {
    const k = r.difficulty ?? "unranked";
    byDiff.set(k, [...(byDiff.get(k) ?? []), r.ms]);
  }
  const order = ["bronze", "silver", "gold", "unranked"];
  const timeByDifficulty = [...byDiff].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([difficulty, ms]) => ({
    difficulty: difficulty as Difficulty | "unranked",
    quests: ms.length,
    avgMinutes: Math.round((ms.reduce((a, b) => a + b, 0) / ms.length / 60_000) * 10) / 10,
  }));

  const party = partyStats(db, w);
  const reviewLoopsByAgent = Object.fromEntries(party.map((p) => [p.agent, p.reviewLoops]));

  // Misrouted: the implementing agent(s) don't match what the routing rules expect for the difficulty.
  const dels = delegationsByQuest(db, w);
  const misrouted: GuildReport["misrouted"] = [];
  for (const [id, targets] of dels) {
    const q = db.prepare("SELECT id, title, difficulty FROM quests WHERE id = ?").get(id) as { id: number; title: string; difficulty: Difficulty | null };
    if (!q?.difficulty) continue;
    const impl = [...new Set(targets.filter((t) => (IMPLEMENTERS as readonly string[]).includes(t)))];
    const expected = EXPECTED[q.difficulty];
    const fits = (t: string) => t === expected || ALSO_OK[q.difficulty!].includes(t);
    const ok = expected === "brain" ? impl.length === 0 : impl.length > 0 && impl.every(fits);
    if (!ok && (impl.length > 0 || expected !== "brain")) misrouted.push({ id: q.id, title: q.title, difficulty: q.difficulty, expected, routedTo: impl.length ? impl : ["(none)"] });
  }

  // est. cost: per-model lines → class; older "Run ended" lines with a total → Unattributed.
  const costRows = db.prepare(
    "SELECT summary, cost_usd_est c FROM events WHERE cost_usd_est IS NOT NULL AND ts >= ? AND ts < ?",
  ).all(w.from, w.to) as { summary: string; c: number }[];
  const costByClass: Record<ClassName, number> = { Scout: 0, Knight: 0, Archmage: 0, Unattributed: 0 };
  for (const r of costRows) {
    const cls = r.summary.startsWith(COST_PREFIX) ? classOfModel(r.summary.slice(COST_PREFIX.length)) : "Unattributed";
    costByClass[cls] += r.c;
  }
  const totalCost = costRows.reduce((a, r) => a + r.c, 0);

  return {
    window: w, completed: questsWhere("completed"), fallen: questsWhere("fallen"),
    timeByDifficulty, reviewLoopsByAgent, misrouted, costByClass, totalCost, costs: costReport(db, w),
  };
}

/** Monday 00:00 (local) of the week `offset` weeks from now, and the next Monday. */
export function weekWindow(offset = 0, now = new Date()): Window {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  const end = new Date(d);
  end.setDate(end.getDate() + 7);
  return { from: d.toISOString(), to: end.toISOString() };
}
