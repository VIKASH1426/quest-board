// Shapes shared by the presence server piece, the reducer and the Legion room.
// Browser-safe: no imports from the store (it pulls node:fs, see Learnings).

/** One quest-log row, as the reducer sees it (same shape as `events`, fewer columns). */
export interface PresenceEvent {
  id: number;
  quest_id: number;
  ts: string;
  agent: string;
  type: string;
  summary: string;
}

/** What the room needs to know about a quest. `spent` = est. cost so far (whole quest). */
export interface PresenceQuest {
  id: number;
  title: string;
  repo_path: string;
  status: string;
  difficulty: string | null;
  spent: number;
  updated_at: string;
}

/** A pending approval (only pending ones are sent). */
export interface PresenceApproval { id: number; quest_id: number; kind: string }

/** A quest the runner is working on right now (from the runner state file). */
export interface PresenceRun { questId: number; mode: string; since: string }

/** Everything that isn't an event: quests, pending approvals, the runner's running list. */
export interface World {
  at: string;
  quests: PresenceQuest[];
  approvals: PresenceApproval[];
  running: PresenceRun[];
}

/** agent name → model ("haiku", "sonnet", "opus", or a full model id). */
export type Roster = Record<string, string>;

/** What the server sends: a snapshot first, then changes. Demo mode feeds the same shapes. */
export type PresenceInput =
  | { kind: "events"; events: PresenceEvent[] }
  | { kind: "world"; world: World };

export const SOLDIER_STATES = ["idle", "rising", "marching", "working", "waiting", "returning", "fallen"] as const;
export type SoldierState = (typeof SOLDIER_STATES)[number];

export type ActivityIcon = "edit" | "run" | "test" | "read" | "tool" | "blocked";
export interface Activity { text: string; icon: ActivityIcon }
