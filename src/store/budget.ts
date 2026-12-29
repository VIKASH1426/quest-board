// Quest budgets, in est. USD (the API-equivalent cost Claude Code reports; on the plan this is usage, not billing).
// Pure functions, shared by the runner (to cap each run) and the UI (to show "spent $x of $y").
import type { Difficulty } from "./types";

/** A budget from env, or the default. Ignores junk and non-positive values. */
const fromEnv = (name: string, def: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : def;
};

/** Base budget per quest, by difficulty. "plan" = unknown difficulty, and the cap for any one planning run. */
export function budgets() {
  return {
    bronze: fromEnv("QUEST_BUDGET_BRONZE", 0.5),
    silver: fromEnv("QUEST_BUDGET_SILVER", 1.5),
    gold: fromEnv("QUEST_BUDGET_GOLD", 4),
    plan: fromEnv("QUEST_BUDGET_PLAN", 0.75),
  };
}

/** The base budget for one difficulty (unknown → the planning budget). Also what "Raise budget" adds. */
export function baseBudget(difficulty: Difficulty | null): number {
  const b = budgets();
  return difficulty ? b[difficulty] : b.plan;
}

/** The whole quest's budget: base + whatever Vikash has added. Planning spend counts towards it. */
export function questBudget(difficulty: Difficulty | null, extraUsd = 0): number {
  return baseBudget(difficulty) + extraUsd;
}

/** Below this, a run isn't worth starting: it would hit the cap almost at once. */
export const MIN_RUN_USD = 0.05;

/**
 * The cap for the next run (`--max-budget-usd`): what's left of the quest budget.
 * A planning run is also capped at the planning budget, so a Gold quest can't spend $4 just planning.
 */
export function runBudget(mode: "plan" | "execute", difficulty: Difficulty | null, spentUsd: number, extraUsd = 0): number {
  const left = questBudget(difficulty, extraUsd) - spentUsd;
  return Math.max(0, mode === "plan" ? Math.min(budgets().plan, left) : left);
}

/** Board-wide budget per day (step 13.4). The runner starts no new run once today's est. spend reaches it. */
export const dailyBudget = () => fromEnv("QUEST_DAILY_BUDGET", 5);

/** "Today" is Vikash's local calendar day. */
export function localDayStart(now = new Date()): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}
export function nextLocalMidnight(now = new Date()): Date {
  const d = localDayStart(now);
  d.setDate(d.getDate() + 1);
  return d;
}
/** e.g. "2026-11-23", in local time. */
export const localDay = (now = new Date()) => now.toLocaleDateString("en-CA");

/** Quest-log prefixes (the UI and the runner look for these). */
export const OVER_BUDGET_PREFIX = "Over budget";
export const BUDGET_RAISED_PREFIX = "Budget raised";

export const usd = (n: number) => `$${n.toFixed(2)}`;
