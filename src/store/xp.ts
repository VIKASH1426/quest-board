// Agent XP and badges (step 18.4). Pure, from the same quest-log stats as the party page, so every point
// can be traced back to events. Shown on /party; the rules are listed there too.
import type { AgentStats } from "./stats";

export const XP_RULES = {
  finishedQuest: 20, // each quest it worked on that passed the Trial or was merged
  report: 5, // each report a subagent delivered
  handedOut: 2, // brain only: each piece of work it delegated
  reviewLoop: -5, // each review loop credited to it
  denial: -1, // each action the allowed list blocked
} as const;
export const XP_PER_LEVEL = 100;

/** `handedOut` is the brain's total delegations (the brain's own `delegations` is 0: nobody delegates to it). */
export function xpFor(s: AgentStats, handedOut = 0): number {
  const r = XP_RULES;
  const raw = s.finishedQuests * r.finishedQuest + s.reports * r.report + (s.agent === "brain" ? handedOut * r.handedOut : 0)
    + s.reviewLoops * r.reviewLoop + s.denials * r.denial;
  return Math.max(0, raw);
}

export const levelFor = (xp: number) => Math.floor(xp / XP_PER_LEVEL) + 1;

export interface Badge { id: string; name: string; why: string }
export const BADGES: (Badge & { earned: (s: AgentStats) => boolean })[] = [
  { id: "first", name: "First quest", why: "Worked on a quest that passed the Trial.", earned: (s) => s.finishedQuests >= 1 },
  { id: "veteran", name: "Veteran", why: "Worked on 10 finished quests.", earned: (s) => s.finishedQuests >= 10 },
  { id: "clean", name: "Clean blade", why: "3+ finished quests and no review loops.", earned: (s) => s.finishedQuests >= 3 && s.reviewLoops === 0 },
  { id: "by-the-book", name: "By the book", why: "10+ actions and none denied.", earned: (s) => s.actions >= 10 && s.denials === 0 },
  { id: "busy", name: "Busy hands", why: "100 actions.", earned: (s) => s.actions >= 100 },
];

export function badgesFor(s: AgentStats): Badge[] {
  return BADGES.filter((b) => b.earned(s)).map(({ id, name, why }) => ({ id, name, why }));
}
