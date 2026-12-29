// Step 17.2: scheduled quests post to the Notice Board on time, once, without piling up.
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { describeSchedule, lastSlot, Schedules } from "../src/store/schedules";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min); // local time
let store: QuestStore;
let sched: Schedules;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); sched = new Schedules(store); });

describe("lastSlot", () => {
  it("daily: today's hour if passed, else yesterday's", () => {
    expect(lastSlot({ every: "daily", weekday: null, hour: 9 }, at(2026, 11, 23, 10))).toEqual(at(2026, 11, 23, 9));
    expect(lastSlot({ every: "daily", weekday: null, hour: 9 }, at(2026, 11, 23, 8))).toEqual(at(2026, 11, 22, 9));
  });
  it("weekly: the latest such weekday and hour", () => {
    // 2026-11-23 is a Monday.
    expect(lastSlot({ every: "weekly", weekday: 1, hour: 9 }, at(2026, 11, 25, 12))).toEqual(at(2026, 11, 23, 9));
    expect(lastSlot({ every: "weekly", weekday: 1, hour: 9 }, at(2026, 11, 23, 8))).toEqual(at(2026, 11, 16, 9));
    expect(describeSchedule({ every: "weekly", weekday: 1, hour: 9 })).toBe("Every Monday at 09:00");
  });
});

describe("postDue", () => {
  const weekly = (created: Date) => sched.add({ title: "Weekly tests + security check", repo_path: SANDBOX_REPO, every: "weekly", weekday: 1, hour: 9 }, created);

  it("doesn't fire for a slot before it was created; fires at the next one, on the Notice Board, once", () => {
    weekly(at(2026, 11, 23, 10)); // Monday 10:00, after this week's 09:00 slot
    expect(sched.postDue(at(2026, 11, 25, 12))).toEqual([]);
    const [q] = sched.postDue(at(2026, 11, 30, 9, 1)); // next Monday 09:01
    expect(q).toMatchObject({ status: "notice_board", title: "Weekly tests + security check" });
    expect(store.listEvents(q.id).at(-1)?.summary).toMatch(/^Posted by schedule #1 \(Every Monday at 09:00\)/);
    expect(sched.postDue(at(2026, 11, 30, 12))).toEqual([]); // same slot: not again
  });

  it("missed slots (runner off) post once, and an untouched previous quest blocks a new one", () => {
    weekly(at(2026, 11, 1, 0));
    expect(sched.postDue(at(2026, 11, 30, 12))).toHaveLength(1); // 4 missed Mondays → 1 quest
    expect(sched.postDue(at(2026, 12, 7, 12))).toEqual([]); // last one still on the Notice Board
    store.updateQuest(1, { status: "war_room" }); // Vikash started it
    expect(sched.postDue(at(2026, 12, 14, 12))).toHaveLength(1);
  });

  it("disabled schedules don't post; repos must be allowlisted", () => {
    const s = weekly(at(2026, 11, 1, 0));
    sched.setEnabled(s.id, false);
    expect(sched.postDue(at(2026, 11, 30, 12))).toEqual([]);
    expect(() => sched.add({ title: "x", repo_path: "C:\\elsewhere", every: "daily", hour: 9 })).toThrow(/allowlist/);
    expect(() => sched.add({ title: "x", repo_path: SANDBOX_REPO, every: "weekly", hour: 9 })).toThrow(/weekday/);
  });
});
