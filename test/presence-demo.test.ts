import { describe, expect, it } from "vitest";
import { DEMO_STEPS, demoInputs } from "../src/presence/demo";
import { EMPTY_PRESENCE, orders, reduceAll, throneSeals, wardenState, type PresenceState } from "../src/presence/reducer";

const STEP_MS = 4_000;
const start = Date.UTC(2026, 10, 24, 12, 0, 0);

/** State after each step, played STEP_MS apart (as the room's Play does). */
function playAll(): PresenceState[] {
  const out: PresenceState[] = [];
  let s = EMPTY_PRESENCE;
  DEMO_STEPS.forEach((_, i) => {
    s = reduceAll(demoInputs(i, start + i * STEP_MS), s);
    out.push(s);
  });
  return out;
}
const who = (s: PresenceState) => Object.fromEntries(s.posts.map((p) => [`${p.agent}@${p.questId}`, p.state]));
const chips = (s: PresenceState) => orders(s).map((o) => o.chip);

describe("demo mode (same reducer as live)", () => {
  const s = playAll();

  it("has the mockup's 8 steps", () => expect(DEMO_STEPS).toHaveLength(8));

  it("tells the whole story", () => {
    expect(who(s[0])).toEqual({});
    expect(chips(s[0])).toEqual(["New", "New"]);
    expect(wardenState(s[1])).toBe("planning");
    expect(chips(s[1])).toEqual(["Planning", "Planning"]);
    expect(who(s[2])).toEqual({ "quick-fixer@101": "rising", "implementer@102": "rising" });
    expect(wardenState(s[2], start + 2 * STEP_MS + 500)).toBe("routing");
    expect(who(s[3])).toEqual({ "quick-fixer@101": "working", "implementer@102": "working" });
    expect(s[3].posts.find((p) => p.agent === "implementer")!.activity!.text).toBe("editing weekly.ts");
    expect(who(s[4])).toMatchObject({ "quick-fixer@101": "returning", "test-runner@101": "working" });
    expect(chips(s[4])).toEqual(["Testing", "Working"]);
    expect(who(s[5])).toMatchObject({ "implementer@102": "returning", "reviewer@102": "rising", "test-runner@101": "working" });
    expect(who(s[6])).toMatchObject({ "test-runner@101": "waiting", "reviewer@102": "working" });
    expect(chips(s[6])).toEqual(["Needs you", "Testing"]);
    expect(who(s[7])).toEqual({ "test-runner@101": "waiting", "reviewer@102": "waiting" });
    expect(chips(s[7])).toEqual(["Needs you", "Needs you"]);
    expect(wardenState(s[7])).toBe("idle");
    expect(throneSeals(s[7])).toEqual([]);
    expect(s[7].approvals).toHaveLength(2);
  });

  it("finished soldiers settle back into the pool after a few seconds", () => {
    expect(who(s[6])["quick-fixer@101"]).toBeUndefined();
  });

  it("the log strip has a plain-language line for the work", () => {
    const lines = s[7].log.map((l) => l.text);
    expect(lines).toContain("started editing README.md in fitness-app");
    expect(lines).toContain("finished in fitness-app: all green");
  });

  it("Reset = replay from empty gives the same result", () => {
    expect(playAll()[7].posts).toEqual(s[7].posts);
  });
});
