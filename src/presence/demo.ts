// Demo mode: a scripted story in the same shapes as real `events` rows and world updates, fed through
// the same reducer as live mode. Runs only in the browser; never touches the database or the runner.
// The story follows the approved mockup's 8 steps: a simple order for Flicker, a medium one for Bastion,
// then Sentry tests and Arbiter reviews, and both end waiting for Vikash's seal.
import type { PresenceEvent, PresenceInput, PresenceQuest, Roster, World } from "./types";

export const DEMO_ROSTER: Roster = {
  brain: "sonnet", "quick-fixer": "haiku", implementer: "sonnet", "test-runner": "haiku", reviewer: "sonnet",
};

const FIT = "C:\\demo\\fitness-app";
const GUILD = "C:\\demo\\guild-hall";
const T1 = 101; // simple
const T2 = 102; // medium

const quest = (id: number, status: string, at: string): PresenceQuest => id === T1
  ? { id, title: "Fix README typo", repo_path: FIT, status, difficulty: "bronze", spent: 0.04, updated_at: at }
  : { id, title: "Weekly summary API", repo_path: GUILD, status, difficulty: "silver", spent: 0.31, updated_at: at };

interface Line { q: number; agent: string; type: string; summary: string }
interface DemoStep {
  caption: string;
  lines: Line[];
  /** Quest statuses after this step, which runs are going, and pending approvals. */
  world?: { s1: string; s2: string; running: [number, string][]; approvals: [number, number][] };
}

export const DEMO_STEPS: DemoStep[] = [
  {
    caption: "Two new orders arrive. The legion sleeps in the shadow pool; only their eyes glow.",
    lines: [],
    world: { s1: "war_room", s2: "war_room", running: [], approvals: [] },
  },
  {
    caption: "The Warden (the brain) studies both orders: one simple, one medium.",
    lines: [
      { q: T1, agent: "brain", type: "tool_call", summary: `Read ${FIT}\\README.md` },
      { q: T2, agent: "brain", type: "tool_call", summary: `Grep` },
    ],
    world: { s1: "war_room", s2: "war_room", running: [[T1, "plan"], [T2, "plan"]], approvals: [] },
  },
  {
    caption: "Flicker (Haiku) rises for the simple order, Bastion (Sonnet) for the medium one. They march out.",
    lines: [
      { q: T1, agent: "brain", type: "delegate", summary: "→ quick-fixer: Fix the typo in README.md" },
      { q: T2, agent: "brain", type: "delegate", summary: "→ implementer: Add the weekly summary endpoint" },
    ],
    world: { s1: "on_quest", s2: "on_quest", running: [[T1, "execute"], [T2, "execute"]], approvals: [] },
  },
  {
    caption: "Both fight their tasks on the battlegrounds.",
    lines: [
      { q: T1, agent: "quick-fixer", type: "tool_call", summary: `Edit ${FIT}\\README.md` },
      { q: T2, agent: "implementer", type: "tool_call", summary: `Write ${GUILD}\\src\\api\\weekly.ts` },
    ],
  },
  {
    caption: "Flicker is done and dissolves back into shadow. Sentry rises to test the change.",
    lines: [
      { q: T1, agent: "quick-fixer", type: "result", summary: "completed: Fixed 'recieve' → 'receive' in README.md" },
      { q: T1, agent: "brain", type: "delegate", summary: "→ test-runner: Run the tests" },
      { q: T1, agent: "test-runner", type: "tool_call", summary: "Bash npm test" },
    ],
  },
  {
    caption: "Bastion returns. Arbiter rises to judge the diff.",
    lines: [
      { q: T2, agent: "implementer", type: "result", summary: "completed: Added GET /api/weekly with tests" },
      { q: T2, agent: "brain", type: "delegate", summary: "→ reviewer: Review the weekly summary diff" },
    ],
  },
  {
    caption: "Tests pass. The first order waits for your approval.",
    lines: [
      { q: T1, agent: "test-runner", type: "result", summary: "completed: RESULT: PASS (12 passed)" },
      { q: T2, agent: "reviewer", type: "tool_call", summary: `Read ${GUILD}\\src\\api\\weekly.ts` },
      { q: T1, agent: "brain", type: "status_change", summary: "on_quest → awaiting_seal" },
      { q: T1, agent: "brain", type: "result", summary: "Run ended: success. 9 turns, 0 denied tool calls." },
    ],
    world: { s1: "awaiting_seal", s2: "on_quest", running: [[T2, "execute"]], approvals: [[9001, T1]] },
  },
  {
    caption: "Judgement passed. The legion sleeps again; both orders wait for your approval.",
    lines: [
      { q: T2, agent: "reviewer", type: "result", summary: "completed: VERDICT: APPROVE" },
      { q: T2, agent: "brain", type: "status_change", summary: "on_quest → awaiting_seal" },
      { q: T2, agent: "brain", type: "result", summary: "Run ended: success. 14 turns, 0 denied tool calls." },
    ],
    world: { s1: "awaiting_seal", s2: "awaiting_seal", running: [], approvals: [[9001, T1], [9002, T2]] },
  },
];

/** The inputs for step `i` (0-based), stamped at `now` (events 50 ms apart, the world just after). */
export function demoInputs(i: number, now: number): PresenceInput[] {
  const step = DEMO_STEPS[i];
  const out: PresenceInput[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();
  const events: PresenceEvent[] = step.lines.map((l, k) => ({
    id: (i + 1) * 100 + k, quest_id: l.q, ts: iso(now + k * 50), agent: l.agent, type: l.type, summary: l.summary,
  }));
  if (events.length) out.push({ kind: "events", events });
  if (step.world) {
    const at = iso(now + step.lines.length * 50);
    const w = step.world;
    const world: World = {
      at,
      quests: [quest(T1, w.s1, at), quest(T2, w.s2, at)],
      running: w.running.map(([questId, mode]) => ({ questId, mode, since: at })),
      approvals: w.approvals.map(([id, quest_id]) => ({ id, quest_id, kind: "action" })),
    };
    out.push({ kind: "world", world });
  }
  return out;
}

/** Approval ids used by the demo (the room shows a "demo only" note instead of the real seal). */
export const isDemoApproval = (id: number) => id >= 9000;
