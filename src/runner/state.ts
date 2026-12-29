// Runner state shared with the UI through a small JSON file (data/runner-state.json):
// a heartbeat (is the runner alive?) and the usage-limit pause (banner + "Resume now").
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";

export interface RunnerState {
  heartbeat: string | null; // last time the runner loop ticked
  /** usage = the plan's usage limit; daily = Quest Board's own daily budget (step 13.4). */
  paused: null | { reason: string; since: string; until: string; kind?: "usage" | "daily" };
  resumeRequested: boolean; // set by the UI's "Resume now" button
  /** Local day ("2026-11-23") on which Vikash pressed "Resume now" on a daily-budget pause: no daily limit for the rest of it. */
  dailyOverride: string | null;
  /** Real plan usage (0..1) as last seen in a run's stream, and when. The board shows it with that time. */
  planUsage: null | { fiveHour: number | null; sevenDay: number | null; at: string };
  /** Quests being worked on right now (step 18.3: up to 2 at once). */
  running: RunningQuest[];
}

export interface RunningQuest { questId: number; mode: string; since: string }

export const statePath = () => process.env.QUEST_STATE_FILE || path.join(ROOT, "data", "runner-state.json");

const EMPTY: RunnerState = { heartbeat: null, paused: null, resumeRequested: false, dailyOverride: null, planUsage: null, running: [] };

export function readState(): RunnerState {
  try {
    return existsSync(/*turbopackIgnore: true*/ statePath()) ? { ...EMPTY, ...JSON.parse(readFileSync(/*turbopackIgnore: true*/ statePath(), "utf8")) } : { ...EMPTY };
  } catch {
    return { ...EMPTY }; // half-written file: treat as empty, next tick rewrites it
  }
}

/** Add or remove one running quest (read-modify-write; the runner is one process, and writes are synchronous). */
export function markRunning(r: RunningQuest) {
  writeState({ running: [...readState().running.filter((x) => x.questId !== r.questId), r] });
}
export function markDone(questId: number) {
  writeState({ running: readState().running.filter((x) => x.questId !== questId) });
}

export function writeState(patch: Partial<RunnerState>): RunnerState {
  const next = { ...readState(), ...patch };
  mkdirSync(/*turbopackIgnore: true*/ path.dirname(statePath()), { recursive: true });
  // Write to a temp file then rename: the UI never reads a half-written file.
  const tmp = statePath() + ".tmp";
  writeFileSync(/*turbopackIgnore: true*/ tmp, JSON.stringify(next, null, 2));
  renameSync(/*turbopackIgnore: true*/ tmp, statePath());
  return next;
}
