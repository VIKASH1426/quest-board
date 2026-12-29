// Scheduled quests (step 17.2). A schedule posts a quest to the Notice Board at a local time, daily or weekly.
// Posting never starts a run: planning uses Claude usage, so Vikash moves it to the War Room himself.
// Only the UI manages schedules (no MCP tool), so the brain can't schedule work for itself.
import type Database from "better-sqlite3";
import type { QuestStore } from "./store";
import { RuleError } from "./store";
import { describeSchedule, lastSlot, type Schedule } from "./schedule-time";
import type { Quest } from "./types";

// The pure helpers live in schedule-time.ts (no server imports), so the browser can use them too.
export { describeSchedule, lastSlot, WEEKDAYS, type Schedule } from "./schedule-time";

export type NewSchedule = Pick<Schedule, "title" | "repo_path" | "every" | "hour"> &
  Partial<Pick<Schedule, "description" | "difficulty" | "weekday">>;

export class Schedules {
  private db: Database.Database;
  constructor(private store: QuestStore) { this.db = store.db; }

  list(): Schedule[] {
    return this.db.prepare("SELECT * FROM schedules ORDER BY id").all() as Schedule[];
  }

  get(id: number): Schedule {
    const s = this.db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Schedule | undefined;
    if (!s) throw new RuleError(`Schedule ${id} not found.`);
    return s;
  }

  add(input: NewSchedule, now = new Date()): Schedule {
    if (!input.title.trim()) throw new RuleError("Give the scheduled quest a title.");
    if (!this.store.isRepoAllowed(input.repo_path)) throw new RuleError(`Repo "${input.repo_path}" is not on the allowlist.`);
    if (!Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23) throw new RuleError("Hour must be 0-23.");
    if (input.every === "weekly" && !(Number.isInteger(input.weekday) && input.weekday! >= 0 && input.weekday! <= 6)) {
      throw new RuleError("Pick a weekday for a weekly schedule.");
    }
    const r = this.db.prepare(
      `INSERT INTO schedules (title, description, repo_path, difficulty, every, weekday, hour, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(input.title.trim(), input.description ?? "", input.repo_path, input.difficulty ?? null, input.every,
      input.every === "weekly" ? input.weekday : null, input.hour, now.toISOString());
    return this.get(Number(r.lastInsertRowid));
  }

  setEnabled(id: number, enabled: boolean): Schedule {
    this.get(id);
    this.db.prepare("UPDATE schedules SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    return this.get(id);
  }

  remove(id: number): void {
    this.get(id);
    this.db.prepare("DELETE FROM schedules WHERE id = ?").run(id);
  }

  /**
   * Post every schedule that's due (called by the runner each tick). Due = its latest slot passed after it was
   * created and after its last run. Missed slots (runner off) post once, not once per slot. Skipped while the last
   * quest it posted is still untouched on the Notice Board, so they don't pile up.
   */
  postDue(now = new Date()): Quest[] {
    const posted: Quest[] = [];
    for (const s of this.list().filter((x) => x.enabled)) {
      const slot = lastSlot(s, now);
      const since = new Date(s.last_run_at ?? s.created_at);
      if (slot <= since) continue;
      this.db.prepare("UPDATE schedules SET last_run_at = ? WHERE id = ?").run(now.toISOString(), s.id);
      const prev = s.last_quest_id ? (this.db.prepare("SELECT status FROM quests WHERE id = ?").get(s.last_quest_id) as { status: string } | undefined) : undefined;
      if (prev?.status === "notice_board") continue;
      if (!this.store.isRepoAllowed(s.repo_path)) continue; // repo left the allowlist since
      const q = this.store.createQuest({ title: s.title, description: s.description, repo_path: s.repo_path, difficulty: s.difficulty ?? undefined }, "schedule");
      this.store.addEvent(q.id, { agent: "schedule", type: "status_change", summary: `Posted by schedule #${s.id} (${describeSchedule(s)}). Move it to the War Room when you want it to run.` });
      this.db.prepare("UPDATE schedules SET last_quest_id = ? WHERE id = ?").run(q.id, s.id);
      posted.push(q);
    }
    return posted;
  }
}
