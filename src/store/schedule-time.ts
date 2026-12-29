// Pure schedule helpers (step 17.2), with no server imports, so the browser bundle can use them too.
import type { Difficulty } from "./types";

export interface Schedule {
  id: number;
  title: string;
  description: string;
  repo_path: string;
  difficulty: Difficulty | null;
  every: "daily" | "weekly";
  weekday: number | null; // 0 = Sunday … 6 = Saturday (weekly only)
  hour: number; // 0-23, local time
  enabled: number; // 0 | 1
  last_run_at: string | null;
  last_quest_id: number | null;
  created_at: string;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The most recent scheduled moment at or before `now` (local time). */
export function lastSlot(s: Pick<Schedule, "every" | "weekday" | "hour">, now: Date): Date {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(s.hour);
  if (s.every === "daily") {
    if (d > now) d.setDate(d.getDate() - 1);
  } else {
    const back = (d.getDay() - (s.weekday ?? 1) + 7) % 7;
    d.setDate(d.getDate() - back);
    if (d > now) d.setDate(d.getDate() - 7);
  }
  return d;
}

/** "Every Monday at 09:00" */
export const describeSchedule = (s: Pick<Schedule, "every" | "weekday" | "hour">) =>
  `Every ${s.every === "daily" ? "day" : WEEKDAYS[s.weekday ?? 1]} at ${String(s.hour).padStart(2, "0")}:00`;
