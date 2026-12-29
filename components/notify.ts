// Browser notifications (step 17.3): which notices to show, from the previous and the new board poll.
// Pure (no browser APIs), so it's unit-tested; Board.tsx does the showing.
import type { Status } from "@/src/store/types";

export interface QuestSnap { id: number; title: string; status: Status; report: string | null }
export interface Notice { tag: string; title: string; body: string; url: string }

export const BUDGET_WARN_SHARE = 0.8;

/**
 * Notices for quests that moved since the last poll: newly Awaiting your seal, or newly Trial complete.
 * On the first poll (prev = null) nothing is announced: those states aren't news.
 */
export function questNotices(prev: Map<number, QuestSnap> | null, next: QuestSnap[]): Notice[] {
  if (!prev) return [];
  const out: Notice[] = [];
  for (const q of next) {
    const before = prev.get(q.id);
    const wasDone = before?.status === "trial" && !!before.report;
    if (q.status === "awaiting_seal" && before?.status !== "awaiting_seal") {
      out.push({ tag: `seal-${q.id}`, title: `Quest #${q.id} needs your seal`, body: q.title, url: `/quests/${q.id}` });
    } else if (q.status === "trial" && q.report && !wasDone) {
      out.push({ tag: `done-${q.id}`, title: `Quest #${q.id} passed the Trial`, body: `${q.title}: ready for you to merge.`, url: `/quests/${q.id}` });
    }
  }
  return out;
}

/** One notice per day when today's est. spend crosses 80% of the daily budget. */
export function budgetNotice(today: { spent: number; limit: number }, day: string, lastWarnedDay: string | null): Notice | null {
  if (lastWarnedDay === day || today.limit <= 0 || today.spent < today.limit * BUDGET_WARN_SHARE) return null;
  return {
    tag: `budget-${day}`, url: "/",
    title: `Daily budget ${Math.round((today.spent / today.limit) * 100)}% used`,
    body: `est. $${today.spent.toFixed(2)} of $${today.limit.toFixed(2)} today. New runs stop at 100% unless you press Resume now.`,
  };
}
