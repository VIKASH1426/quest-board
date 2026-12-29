// The display queue (one "lane" per soldier). The reducer gives TRUE states the moment they happen;
// fast agents would flash between them too quickly to read. Each lane plays its state changes in
// order, and a change waits until the current state has shown for its minimum time (Legion design A6).
// It also fills in the steps a jump skips: idle → working plays rising → marching → working.
// Pure and browser-safe; the room calls advance() on a timer.
import type { Activity, SoldierState } from "./types";

export const MIN_MS: Record<SoldierState, number> = {
  idle: 0, rising: 1200, marching: 1800, working: 1500, waiting: 0, returning: 1200, fallen: 1200,
};
/** A lane never holds more than this many waiting steps; older ones are dropped (the soldier skips ahead). */
export const MAX_PENDING = 6;

export interface Target {
  state: SoldierState;
  questId: number | null;
  activity: Activity | null;
  bubble: string | null;
  approvalId: number | null;
}
export interface Shown extends Target { at: number }
export interface Lane { shown: Shown; pending: Target[] }

const HOME: SoldierState[] = ["idle", "returning", "fallen"];
const FIELD: SoldierState[] = ["marching", "working", "waiting"];

export const IDLE: Target = { state: "idle", questId: null, activity: null, bubble: null, approvalId: null };
export const newLane = (now: number): Lane => ({ shown: { ...IDLE, at: now - 60_000 }, pending: [] });

const step = (state: SoldierState, t: Target, extra: Partial<Target> = {}): Target =>
  ({ state, questId: t.questId, activity: null, bubble: null, approvalId: null, ...extra });

/** The display steps that lead from `from` to the true state `t`. */
export function expand(from: Target, t: Target): Target[] {
  const home = HOME.includes(from.state);
  const sameQuest = from.questId === t.questId;
  switch (t.state) {
    case "rising":
      if (home) return [step("rising", t), step("marching", t)];
      if (from.state === "rising" && sameQuest) return [step("marching", t)];
      return sameQuest ? [] : [step("marching", t)];
    case "working":
    case "waiting": {
      if (home) return [step("rising", t), step("marching", t), t];
      if (from.state === "rising") return [step("marching", t), t];
      return sameQuest ? [t] : [step("marching", t), t];
    }
    case "returning":
      // Never seen leaving (e.g. a snapshot after it already finished): stay home, no flash.
      if (home) return [];
      return [t, { ...IDLE }];
    case "fallen":
      if (home) return [];
      return [t, step("returning", t, { bubble: null }), { ...IDLE }];
    case "idle":
      if (from.state === "idle") return [];
      if (from.state === "returning" || from.state === "fallen") return [{ ...IDLE }];
      return [step("returning", from, { bubble: from.bubble }), { ...IDLE }];
    case "marching":
      return sameQuest && FIELD.includes(from.state) ? [] : [step("marching", t)];
  }
}

/** Tell the lane where the soldier truly is now. */
export function enqueue(lane: Lane, t: Target): Lane {
  // Coming straight back to the same quest (e.g. finished, then the quest waits for a seal)? If the walk
  // home hasn't started yet, skip it: stay on the field, keeping the "done" bubble.
  if ((t.state === "waiting" || t.state === "working") && lane.pending.length >= 2) {
    const [ret, rest] = [lane.pending.at(-2)!, lane.pending.at(-1)!];
    if (ret.state === "returning" && ret.questId === t.questId && rest.state === "idle") {
      const pending = lane.pending.slice(0, -2);
      return enqueue({ ...lane, pending }, { ...t, bubble: t.bubble ?? ret.bubble });
    }
  }
  const last: Target = lane.pending.at(-1) ?? lane.shown;
  if (last.state === t.state && last.questId === t.questId) {
    // Same state: update the bubble/activity in place, no new step (keeps a busy agent from re-queuing).
    const merged = { ...last, activity: t.activity, bubble: t.bubble, approvalId: t.approvalId };
    return lane.pending.length
      ? { ...lane, pending: [...lane.pending.slice(0, -1), merged] }
      : { ...lane, shown: { ...lane.shown, ...merged } };
  }
  let pending = [...lane.pending, ...expand(last, t)];
  if (pending.length > MAX_PENDING) pending = pending.slice(pending.length - MAX_PENDING);
  return { ...lane, pending };
}

/** Move on to the next step(s) whose turn has come. Returns the same object when nothing changed. */
export function advance(lane: Lane, now: number): Lane {
  let { shown, pending } = lane;
  let changed = false;
  while (pending.length && now - shown.at >= MIN_MS[shown.state]) {
    const [next, ...rest] = pending;
    shown = { ...next, at: now };
    pending = rest;
    changed = true;
  }
  return changed ? { shown, pending } : lane;
}
