import { describe, expect, it } from "vitest";
import { advance, enqueue, IDLE, MAX_PENDING, MIN_MS, newLane, type Lane, type Target } from "../src/presence/queue";
import type { SoldierState } from "../src/presence/types";

const t = (state: SoldierState, questId: number | null = 1, extra: Partial<Target> = {}): Target =>
  ({ state, questId, activity: null, bubble: null, approvalId: null, ...extra });
const states = (l: Lane) => [l.shown.state, ...l.pending.map((p) => p.state)];

/** Run the lane forward in 100 ms ticks and record each state as it's shown, with when. */
function play(lane: Lane, from: number, ms: number) {
  const seen: [SoldierState, number][] = [[lane.shown.state, from]];
  for (let now = from; now <= from + ms; now += 100) {
    const next = advance(lane, now);
    if (next !== lane) seen.push([next.shown.state, now]);
    lane = next;
  }
  return { lane, seen };
}

describe("display queue", () => {
  it("fills in the steps a jump skips: idle → working plays rising, marching, working", () => {
    const l = enqueue(newLane(0), t("working", 1, { activity: { icon: "edit", text: "editing a.ts" } }));
    expect(states(l)).toEqual(["idle", "rising", "marching", "working"]);
    expect(l.pending.at(-1)!.activity!.text).toBe("editing a.ts");
  });

  it("each state shows for at least its minimum time", () => {
    let l = enqueue(newLane(0), t("working"));
    l = enqueue(l, t("returning", 1, { bubble: "done" }));
    const { seen } = play(l, 0, 10_000);
    expect(seen.map((s) => s[0])).toEqual(["idle", "rising", "marching", "working", "returning", "idle"]);
    for (let i = 1; i < seen.length - 1; i++) {
      const [state, at] = seen[i];
      expect(seen[i + 1][1] - at).toBeGreaterThanOrEqual(MIN_MS[state]);
    }
  });

  it("a fast agent (rise, work, finish within one tick) still plays every step: no flicker", () => {
    let l = newLane(0);
    for (const x of [t("rising"), t("working"), t("returning", 1, { bubble: "all green" })]) l = enqueue(l, x);
    expect(states(l)).toEqual(["idle", "rising", "marching", "working", "returning", "idle"]);
    expect(l.pending.find((p) => p.state === "returning")!.bubble).toBe("all green");
  });

  it("activity updates in the same state change text, not the queue", () => {
    let l: Lane = { shown: { ...t("working"), at: 0 }, pending: [] };
    l = enqueue(l, t("working", 1, { activity: { icon: "read", text: "reading the code" } }));
    l = enqueue(l, t("working", 1, { activity: { icon: "edit", text: "editing b.ts" } }));
    expect(l.pending).toEqual([]);
    expect(l.shown.activity!.text).toBe("editing b.ts");
  });

  it("a failure flickers, returns, then rests", () => {
    let l: Lane = { shown: { ...t("working"), at: 0 }, pending: [] };
    l = enqueue(l, t("fallen"));
    expect(states(l)).toEqual(["working", "fallen", "returning", "idle"]);
  });

  it("waiting (kneeling) after work; sealed → home", () => {
    let l: Lane = { shown: { ...t("returning"), at: 0 }, pending: [{ ...IDLE }] };
    l = enqueue(l, t("waiting", 1, { approvalId: 7 }));
    expect(states(l)).toEqual(["returning", "idle", "rising", "marching", "waiting"]);
    l = enqueue(l, { ...IDLE });
    expect(states(l).slice(-2)).toEqual(["returning", "idle"]);
  });

  it("finished then kneels on the same quest: no walk home and back, the bubble stays", () => {
    let l: Lane = { shown: { ...t("working"), at: 0 }, pending: [] };
    l = enqueue(l, t("returning", 1, { bubble: "all green" }));
    l = enqueue(l, t("waiting", 1, { approvalId: 3 }));
    expect(states(l)).toEqual(["working", "waiting"]);
    expect(l.pending[0]).toMatchObject({ bubble: "all green", approvalId: 3 });
  });

  it("an agent already home that we never saw leave stays put", () => {
    expect(states(enqueue(newLane(0), t("returning")))).toEqual(["idle"]);
    expect(states(enqueue(newLane(0), t("fallen")))).toEqual(["idle"]);
    expect(states(enqueue(newLane(0), { ...IDLE }))).toEqual(["idle"]);
  });

  it("moving to another quest marches straight there", () => {
    const l: Lane = { shown: { ...t("working", 1), at: 0 }, pending: [] };
    expect(enqueue(l, t("working", 2)).pending.map((p) => [p.state, p.questId])).toEqual([["marching", 2], ["working", 2]]);
  });

  it("a long backlog is capped", () => {
    let l = newLane(0);
    for (let i = 0; i < 10; i++) l = enqueue(enqueue(l, t("working", i)), { ...IDLE });
    expect(l.pending.length).toBeLessThanOrEqual(MAX_PENDING);
    expect(l.pending.at(-1)!.state).toBe("idle");
  });
});
