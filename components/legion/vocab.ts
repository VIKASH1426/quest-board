// Words, colours and shared types for the Legion room (kept apart so the room and its panels don't import each other).
import type { OrderChip } from "@/src/presence/reducer";
import type { Soldier } from "@/src/presence/soldiers";
import type { Activity, SoldierState } from "@/src/presence/types";
import type { Point } from "./geometry";

export const CHIP_COLOR: Record<OrderChip, string> = {
  New: "var(--color-chip-new)", Ready: "var(--color-chip-new)", Planning: "var(--color-chip-planning)",
  Working: "var(--color-chip-working)", Testing: "var(--color-chip-testing)", "Needs you": "var(--color-chip-needs)",
};

export const DIFFICULTY: Record<string, { name: string; color: string }> = {
  bronze: { name: "Simple", color: "var(--color-aura-swift)" },
  silver: { name: "Medium", color: "var(--color-aura-knight)" },
  gold: { name: "Hard", color: "var(--color-aura-warden)" },
};

export const STATE_WORDS: Record<SoldierState, string> = {
  idle: "resting in the pool", rising: "rising", marching: "marching", working: "working",
  waiting: "kneeling, waiting for your seal", returning: "returning", fallen: "fallen",
};

export type Selection =
  | { kind: "soldier"; agent: string }
  | { kind: "battleground"; repo: string }
  | { kind: "seal"; questId: number; approvalId: number };

/** One soldier as drawn: its main body (key = agent) or an echo on a second quest. */
export interface Placed {
  key: string;
  agent: string;
  soldier: Soldier;
  state: SoldierState;
  questId: number | null;
  pos: Point;
  activity: Activity | null;
  bubble: string | null;
  approvalId: number | null;
  echo?: number;
}
