// Which status moves are legal. Anything not listed here is rejected.
// This is the "state machine" (a fixed set of states plus the allowed moves between them),
// and it's why a confused agent can't, for example, jump a quest straight to "completed".
import type { Status } from "./types";

export const TRANSITIONS: Record<Status, readonly Status[]> = {
  notice_board: ["war_room", "fallen"],
  war_room: ["awaiting_seal", "notice_board", "fallen"],
  // plan approved -> ready; plan rejected -> war_room (replan); action approved -> on_quest
  awaiting_seal: ["ready", "war_room", "on_quest", "trial", "fallen"],
  // over budget before the run even starts -> awaiting_seal
  ready: ["on_quest", "awaiting_seal", "fallen"],
  // max turns / risky action -> awaiting_seal; interrupted -> ready (to be resumed)
  on_quest: ["trial", "awaiting_seal", "ready", "fallen"],
  // fixes needed -> on_quest; Vikash requests changes -> ready (step 14.3); merged by Vikash -> completed
  trial: ["on_quest", "ready", "awaiting_seal", "completed", "fallen"],
  completed: [],
  fallen: ["notice_board"], // can be revived as a fresh quest attempt
};

/**
 * Moves Vikash may make by hand in the UI. Everything else is done by the runner or brain
 * (e.g. you can't push a quest to "on_quest"; the runner does that when it starts work).
 * Seal decisions (awaiting_seal → ...) come in step 6 via the approval flow.
 */
export const MANUAL_MOVES: Record<Status, readonly Status[]> = {
  notice_board: ["war_room", "fallen"],
  war_room: ["notice_board", "fallen"],
  // "Needs attention" (no pending request): accept the work as it is. Pending requests use the seal flow.
  awaiting_seal: ["trial", "fallen"],
  ready: ["fallen"],
  on_quest: [],
  trial: ["completed", "fallen"],
  completed: [],
  fallen: ["notice_board"],
};

export function canTransition(from: Status, to: Status): boolean {
  return TRANSITIONS[from].includes(to);
}

export class TransitionError extends Error {
  constructor(from: Status, to: Status) {
    const allowed = TRANSITIONS[from].join(", ") || "nothing (final state)";
    super(`Cannot move a quest from "${from}" to "${to}". Allowed from "${from}": ${allowed}.`);
    this.name = "TransitionError";
  }
}
