// Theme vocabulary: every themed name comes with its plain meaning, shown in small text under it.
import type { AgentName, Difficulty, EventType, Status } from "@/src/store/types";

export const STATUS_META: Record<Status, { name: string; meaning: string; empty: string }> = {
  notice_board: { name: "Notice Board", meaning: "inbox", empty: "No quests posted. Post one to get started." },
  war_room: { name: "War Room", meaning: "planning", empty: "Send a quest here and the brain will plan it." },
  awaiting_seal: { name: "Awaiting your seal", meaning: "needs approval", empty: "Nothing needs your approval." },
  ready: { name: "Ready to depart", meaning: "approved, queued", empty: "No approved quests waiting." },
  on_quest: { name: "On quest", meaning: "running", empty: "No agents working right now." },
  trial: { name: "The Trial", meaning: "tests and review", empty: "Nothing being tested or reviewed." },
  completed: { name: "Completed", meaning: "merged", empty: "Merged quests land here." },
  fallen: { name: "Fallen", meaning: "failed or rejected", empty: "No fallen quests." },
};

/** Button text for a manual move, phrased as what happens. */
export const MOVE_LABEL: Partial<Record<Status, string>> = {
  war_room: "Send to War Room",
  notice_board: "Back to Notice Board",
  completed: "Mark merged",
  trial: "Accept into the Trial",
  fallen: "Abandon",
};

export const CLASSES = {
  scout: { name: "Scout", model: "Haiku", color: "#3cc4b4" },
  knight: { name: "Knight", model: "Sonnet", color: "#a389ff" },
  archmage: { name: "Archmage", model: "Opus", color: "#f0c25a" },
} as const;
export type ClassId = keyof typeof CLASSES;

export const PARTY: { id: AgentName; title: string; cls: ClassId; job: string }[] = [
  { id: "brain", title: "Brain", cls: "knight", job: "Plans, routes and takes the hard quests" },
  { id: "quick-fixer", title: "Quick-fixer", cls: "scout", job: "One-file fixes" },
  { id: "implementer", title: "Implementer", cls: "knight", job: "Multi-file features" },
  { id: "test-runner", title: "Test-runner", cls: "scout", job: "Runs the tests" },
  { id: "reviewer", title: "Reviewer", cls: "knight", job: "Reviews the diff" },
  { id: "scribe", title: "Scribe", cls: "scout", job: "Writes project docs" },
  // Recruited from ECC (affaan-m/ECC)
  { id: "code-explorer", title: "Code-explorer", cls: "knight", job: "Maps how existing code works" },
  { id: "planner", title: "Planner", cls: "archmage", job: "Detailed plans for Gold quests" },
  { id: "code-simplifier", title: "Code-simplifier", cls: "knight", job: "Tidies code, same behaviour" },
  { id: "refactor-cleaner", title: "Refactor-cleaner", cls: "knight", job: "Removes dead code" },
  { id: "performance-optimizer", title: "Performance-optimizer", cls: "knight", job: "Makes slow code fast" },
  { id: "e2e-runner", title: "E2E-runner", cls: "knight", job: "Browser tests (Playwright)" },
  { id: "security-reviewer", title: "Security-reviewer", cls: "knight", job: "Checks for security holes" },
  { id: "pr-test-analyzer", title: "Test-analyzer", cls: "knight", job: "Judges whether tests catch bugs" },
];

export function classOf(agent: string): ClassId | null {
  return PARTY.find((p) => p.id === agent)?.cls ?? null;
}

/** Medals use shape AND text, so colour is never the only signal. */
export const MEDALS: Record<Difficulty, { name: string; meaning: string; glyph: string; color: string }> = {
  bronze: { name: "Bronze", meaning: "simple", glyph: "●", color: "#c98a4b" },
  silver: { name: "Silver", meaning: "medium", glyph: "◆", color: "#c4cad8" },
  gold: { name: "Gold", meaning: "hard", glyph: "★", color: "#f0c25a" },
};

export const EVENT_LABEL: Record<EventType, string> = {
  plan: "Plan",
  delegate: "Delegated",
  tool_call: "Action",
  result: "Result",
  error: "Error",
  approval: "Seal",
  status_change: "Moved",
};
