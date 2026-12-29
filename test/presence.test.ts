import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { activityFor, cleanEvent, stripPaths } from "../src/presence/activity";
import {
  battlegrounds, EMPTY_PRESENCE, orders, postsByAgent, reduce, reduceAll, throneSeals, wardenState,
  type PresenceState,
} from "../src/presence/reducer";
import { buildSoldiers, DEFAULT_NAMES, defaultNames } from "../src/presence/soldiers";
import type { PresenceEvent, PresenceInput, PresenceQuest, World } from "../src/presence/types";

// Quest #2's real quest log (step 5 run): plan, seal, implementer (with a denial), test-runner, reviewer.
const Q2: PresenceEvent[] = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "presence-quest2.json"), "utf8"));
const upTo = (id: number) => Q2.filter((e) => e.id <= id);

const quest = (id: number, status: string, repo = "C:\\Users\\me\\Projects\\quest-sandbox"): PresenceQuest =>
  ({ id, title: `Quest ${id}`, repo_path: repo, status, difficulty: "silver", spent: 0.12, updated_at: "2026-11-23T07:00:00.000Z" });
const world = (at: string, quests: PresenceQuest[], running: number[] = [], approvals: World["approvals"] = []): PresenceInput =>
  ({ kind: "world", world: { at, quests, approvals, running: running.map((questId) => ({ questId, mode: "execute", since: at })) } });
const ev = (id: number, ts: string, agent: string, type: string, summary: string, quest_id = 1): PresenceEvent => ({ id, quest_id, ts, agent, type, summary });
const at = (s: number) => new Date(Date.UTC(2026, 10, 24, 10, 0, s)).toISOString();

const post = (s: PresenceState, agent: string, q = 2) => s.posts.find((p) => p.agent === agent && p.questId === q);
const startExec: PresenceInput = world("2026-11-23T07:28:00.000Z", [quest(2, "on_quest")], [2]);

describe("cleanEvent (privacy: file names only, short commands, masked)", () => {
  it("keeps only file names", () => {
    const e = cleanEvent(Q2.find((x) => x.id === 18)!)!;
    expect(e.summary).toBe("Read math.ts");
    expect(stripPaths("Add median() to src/math.ts and C:\\a\\b\\test.ts")).toBe("Add median() to math.ts and test.ts");
  });

  it("shortens commands and recognises test runs", () => {
    const e = cleanEvent(Q2.find((x) => x.id === 28)!)!;
    expect(e.summary).toBe("Bash npx vitest run");
    expect(activityFor(e.summary)).toEqual({ icon: "test", text: "running tests" });
    expect(activityFor("Bash npm run build")).toEqual({ icon: "run", text: "running npm run build" });
    expect(activityFor("Edit main.ts")).toEqual({ icon: "edit", text: "editing main.ts" });
    expect(activityFor("Grep")).toEqual({ icon: "read", text: "reading the code" });
    expect(activityFor("WebSearch")).toEqual({ icon: "tool", text: "WebSearch" });
  });

  it("drops report contents, plan text and cost lines; masks secrets", () => {
    expect(cleanEvent(Q2.find((x) => x.id === 29)!)!.summary).toBe("completed: RESULT: FAIL");
    expect(cleanEvent(Q2.find((x) => x.id === 35)!)!.summary).toBe("completed: VERDICT: APPROVE");
    expect(cleanEvent(Q2.find((x) => x.id === 25)!)!.summary).toBe("completed");
    expect(cleanEvent(ev(1, at(0), "brain", "plan", "1. edit C:\\secret\\file.ts"))!.summary).toBe("Plan written");
    expect(cleanEvent(ev(1, at(0), "brain", "result", "est. cost: claude-haiku-5-5"))).toBeNull();
    const token = "ghp_" + "a".repeat(30);
    expect(cleanEvent(ev(1, at(0), "implementer", "tool_call", `Bash curl -H ${token} x`))!.summary).not.toContain(token);
    expect(cleanEvent(ev(1, at(0), "implementer", "tool_call", "WebFetch https://example.com/?q=private"))!.summary).toBe("WebFetch");
  });

  it("is idempotent (server and reducer both run it)", () => {
    for (const e of Q2) {
      const once = cleanEvent(e);
      expect(once && cleanEvent(once)).toEqual(once);
    }
  });
});

describe("presence reducer, replaying quest #2", () => {
  const base = reduce(EMPTY_PRESENCE, startExec);

  it("a hand-out makes the agent rise, once (each delegation is logged twice)", () => {
    const s = reduce(base, { kind: "events", events: upTo(17) });
    expect(s.posts.filter((p) => p.agent === "implementer")).toHaveLength(1);
    expect(post(s, "implementer")!.state).toBe("rising");
    expect(s.log.filter((l) => l.text.startsWith("rises"))).toHaveLength(1);
    expect(wardenState(s, Date.parse("2026-11-23T07:28:09.000Z"))).toBe("routing");
  });

  it("tool calls → working with the activity; a denial stays working", () => {
    let s = reduce(base, { kind: "events", events: upTo(18) });
    expect(post(s, "implementer")).toMatchObject({ state: "working", activity: { text: "reading the code" } });
    s = reduce(s, { kind: "events", events: upTo(21) });
    expect(post(s, "implementer")).toMatchObject({ state: "working", activity: { icon: "blocked", text: "blocked: needs approval" } });
    s = reduce(s, { kind: "events", events: upTo(22) });
    expect(post(s, "implementer")!.activity!.text).toBe("editing math.ts");
    expect(s.log.at(-1)!.text).toBe("started editing math.ts in quest-sandbox");
    expect(wardenState(s, Date.parse("2026-11-23T07:28:30.000Z"))).toBe("watching");
  });

  it("results send agents home with the right bubble", () => {
    let s = reduce(base, { kind: "events", events: upTo(25) });
    expect(post(s, "implementer")).toMatchObject({ state: "returning", bubble: "done" });
    s = reduce(s, { kind: "events", events: upTo(29) });
    expect(post(s, "test-runner")).toMatchObject({ state: "returning", bubble: "found failures" });
    s = reduce(s, { kind: "events", events: upTo(35) });
    expect(post(s, "reviewer")).toMatchObject({ state: "returning", bubble: "looks good" });
    // 6 s after the implementer finished, its post has settled (it's back in the pool).
    expect(post(s, "implementer")).toBeUndefined();
  });

  it("feeding the same events again changes nothing", () => {
    const s = reduce(base, { kind: "events", events: upTo(30) });
    expect(reduce(s, { kind: "events", events: upTo(30) })).toEqual(s);
  });
});

describe("approvals (kneeling)", () => {
  it("the last subagent on the quest kneels, then goes home when sealed", () => {
    let s = reduceAll([startExec, { kind: "events", events: upTo(38) }]);
    s = reduce(s, world("2026-11-23T07:28:48.000Z", [quest(2, "awaiting_seal")], [], [{ id: 99, quest_id: 2, kind: "action" }]));
    expect(post(s, "reviewer")).toMatchObject({ state: "waiting", approvalId: 99 });
    expect(throneSeals(s)).toEqual([]);
    expect(orders(s)[0]).toMatchObject({ chip: "Needs you", agent: "reviewer" });
    s = reduce(s, world("2026-11-23T07:30:00.000Z", [quest(2, "ready")]));
    expect(post(s, "reviewer")).toMatchObject({ state: "returning", bubble: "sealed" });
  });

  it("a plan approval (nobody worked yet) shows the seal on the Throne", () => {
    const s = reduceAll([
      { kind: "events", events: upTo(11) },
      world("2026-11-23T07:27:40.000Z", [quest(2, "awaiting_seal")], [], [{ id: 5, quest_id: 2, kind: "plan" }]),
    ]);
    expect(s.posts).toEqual([]);
    expect(throneSeals(s).map((a) => a.id)).toEqual([5]);
    expect(wardenState(s)).toBe("idle");
  });
});

describe("parallel runs (concurrency 2)", () => {
  it("the same agent on two quests has two posts: main body + echo, two battlegrounds", () => {
    const s = reduceAll([
      world(at(0), [quest(1, "on_quest", "C:\\p\\fitness-app"), quest(2, "on_quest", "C:\\p\\guild-hall")], [1, 2]),
      { kind: "events", events: [
        ev(1, at(1), "brain", "delegate", "→ quick-fixer: fix typo", 1),
        ev(2, at(2), "brain", "delegate", "→ quick-fixer: fix other typo", 2),
        ev(3, at(3), "quick-fixer", "tool_call", "Edit C:\\p\\guild-hall\\README.md", 2),
      ] },
    ]);
    const mine = postsByAgent(s).get("quick-fixer")!;
    expect(mine.map((p) => [p.questId, p.state])).toEqual([[1, "rising"], [2, "working"]]);
    expect(battlegrounds(s).map((b) => b.project)).toEqual(["fitness-app", "guild-hall"]);
  });
});

describe("failures", () => {
  const working = reduceAll([
    world(at(0), [quest(1, "on_quest")], [1]),
    { kind: "events", events: [ev(1, at(1), "brain", "delegate", "→ implementer: x"), ev(2, at(2), "implementer", "tool_call", "Edit a.ts")] },
  ]);
  const one = (s: PresenceState) => s.posts.find((p) => p.agent === "implementer")!;

  it("a runner error or a failed run → fallen, and the log says why", () => {
    const s = reduce(working, { kind: "events", events: [ev(3, at(3), "runner", "error", "Runner error: spawn failed")] });
    expect(one(s).state).toBe("fallen");
    expect(s.log.at(-1)!.text).toContain("Runner error: spawn failed");
    const t = reduce(working, { kind: "events", events: [ev(3, at(3), "brain", "result", "Run ended: error_max_turns. 60 turns, 0 denied tool calls.")] });
    expect(one(t).state).toBe("fallen");
  });

  it("a subagent that fails → fallen; Lost in the dungeon is only a warning", () => {
    expect(one(reduce(working, { kind: "events", events: [ev(3, at(3), "implementer", "result", "failed: boom")] })).state).toBe("fallen");
    expect(one(reduce(working, { kind: "events", events: [ev(3, at(3), "runner", "error", "Lost in the dungeon: no activity for 5 min.")] })).state).toBe("working");
  });

  it("the run disappearing from the running list sends active agents home", () => {
    const s = reduce(working, world(at(4), [quest(1, "on_quest")], []));
    expect(one(s)).toMatchObject({ state: "returning" });
  });
});

describe("Warden and Orders", () => {
  it("planning when a run is going with no subagent working", () => {
    const s = reduce(EMPTY_PRESENCE, { kind: "world", world: { at: at(0), quests: [quest(1, "war_room")], approvals: [], running: [{ questId: 1, mode: "plan", since: at(0) }] } });
    expect(wardenState(s)).toBe("planning");
    expect(orders(s)[0].chip).toBe("Planning");
  });

  it("chips: New, Ready, Testing", () => {
    const s = reduceAll([
      world(at(0), [quest(1, "war_room"), quest(2, "ready"), quest(3, "on_quest"), quest(4, "completed")], [3]),
      { kind: "events", events: [ev(1, at(1), "brain", "delegate", "→ test-runner: run tests", 3)] },
    ]);
    expect(orders(s).map((o) => [o.quest.id, o.chip])).toEqual([[1, "New"], [2, "Ready"], [3, "Testing"]]);
  });
});

describe("soldiers", () => {
  const roster = { brain: "sonnet", "quick-fixer": "haiku", implementer: "sonnet", planner: "opus", scribe: "haiku", "code-explorer": "sonnet" };

  it("named soldiers, defaults by model, renames win", () => {
    const s = buildSoldiers(roster, { implementer: "Rampart" });
    expect(s["quick-fixer"]).toMatchObject({ name: "Flicker", silhouette: "swift" });
    expect(s.brain).toMatchObject({ name: "The Warden", silhouette: "warden" });
    expect(s.implementer.name).toBe("Rampart");
    expect(s.planner.silhouette).toBe("warden");
    expect(s.scribe.silhouette).toBe("swift");
    expect(DEFAULT_NAMES).toContain(s.scribe.name);
  });

  it("default names are unique and the same every time", () => {
    const many = ["a1", "a2", "a3", "planner", "scribe", "code-explorer", "e2e-runner", "pr-test-analyzer", "security-reviewer"];
    const n1 = defaultNames(many);
    expect(new Set(Object.values(n1)).size).toBe(many.length);
    expect(defaultNames([...many].reverse())).toEqual(n1);
  });
});
