// The presence reducer: quest-log events + "world" (quests, pending approvals, running list) → where each
// agent is and what it's doing. Pure and browser-safe: live mode and demo mode feed it the same inputs.
// It holds TRUE states only; minimum display times are the browser queue's job (queue.ts).
import { activityFor, cleanEvent, doneBubble, projectName } from "./activity";
import type { Activity, PresenceApproval, PresenceEvent, PresenceInput, PresenceQuest, PresenceRun, World } from "./types";

/** A true state. "marching" and "idle" are display-only (the queue adds them). */
export type PostState = "rising" | "working" | "waiting" | "returning" | "fallen";

/** One agent on one quest. An agent on two quests at once has two posts (the second shows as an echo). */
export interface Post {
  agent: string;
  questId: number;
  state: PostState;
  activity: Activity | null;
  bubble: string | null;
  since: string; // when this state started
  startedAt: string; // when the agent took this task
  approvalId: number | null; // set while waiting (kneeling)
}

export interface LogLine { id: number; ts: string; agent: string | null; questId: number | null; text: string }

export interface PresenceState {
  posts: Post[];
  /** quest id → the last subagent that worked on it (who kneels when it needs approval). */
  lastWorker: Record<number, string>;
  /** agent → its last 5 cleaned events (side panel). */
  recent: Record<string, PresenceEvent[]>;
  quests: Record<number, PresenceQuest>;
  approvals: PresenceApproval[];
  running: PresenceRun[];
  warden: { lastDelegateAt: string | null; activity: Activity | null };
  log: LogLine[];
  lastEventId: number;
  /** Latest time seen in any input (events or world). */
  now: string;
}

export const EMPTY_PRESENCE: PresenceState = {
  posts: [], lastWorker: {}, recent: {}, quests: {}, approvals: [], running: [],
  warden: { lastDelegateAt: null, activity: null }, log: [], lastEventId: 0, now: new Date(0).toISOString(),
};

/** Settled posts (returning/fallen) are dropped this long after they started: the browser has animated them home by then. */
export const SETTLE_MS = 6_000;
/** The Warden shows "routing" this long after a delegation. */
export const ROUTING_MS = 2_500;
const LOG_KEEP = 40;
const NOT_SOLDIERS = new Set(["brain", "runner", "vikash", "subagent"]);
const ACTIVE: PostState[] = ["rising", "working"];
// Runner error lines that mean the run failed (Lost in the dungeon is only a warning).
const FAILURE = /^(Runner error|Interrupted|Refused)|Retrying once|Already retried|has fallen/;

const later = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);
const questLabel = (s: PresenceState, id: number) => {
  const q = s.quests[id];
  return q ? projectName(q.repo_path) : `quest #${id}`;
};

function setPost(s: PresenceState, agent: string, questId: number, patch: Partial<Post>, ts: string): Post {
  let p = s.posts.find((x) => x.agent === agent && x.questId === questId);
  if (!p) {
    p = { agent, questId, state: "rising", activity: null, bubble: null, since: ts, startedAt: ts, approvalId: null };
    s.posts.push(p);
  }
  if (patch.state && patch.state !== p.state) p.since = ts;
  Object.assign(p, patch);
  return p;
}

function log(s: PresenceState, e: { id: number; ts: string; quest_id: number | null }, agent: string | null, text: string) {
  s.log.push({ id: e.id, ts: e.ts, agent, questId: e.quest_id, text });
  if (s.log.length > LOG_KEEP) s.log.splice(0, s.log.length - LOG_KEEP);
}

/** Active posts on a quest → fallen or returning (a run ended). Kneeling posts stay. */
function endQuestPosts(s: PresenceState, questId: number, to: "returning" | "fallen", ts: string) {
  for (const p of s.posts) {
    if (p.questId === questId && ACTIVE.includes(p.state)) {
      setPost(s, p.agent, questId, { state: to, bubble: to === "fallen" ? "fell" : p.bubble ?? "done", activity: null }, ts);
    }
  }
}

function applyEvent(s: PresenceState, raw: PresenceEvent) {
  if (raw.id <= s.lastEventId) return; // already seen (snapshot + delta overlap, dev-mode double effects)
  s.lastEventId = raw.id;
  s.now = later(s.now, raw.ts);
  const e = cleanEvent(raw);
  if (!e) return;
  const { agent, quest_id: q, ts } = e;
  const where = questLabel(s, q);
  if (!NOT_SOLDIERS.has(agent)) {
    const list = (s.recent[agent] ??= []);
    list.push(e);
    if (list.length > 5) list.splice(0, list.length - 5);
  }

  if (e.type === "delegate") {
    const m = /^→\s*([^:]+):/.exec(e.summary);
    if (!m) return;
    const sub = m[1].trim();
    s.warden.lastDelegateAt = ts;
    const existing = s.posts.find((p) => p.agent === sub && p.questId === q);
    if (existing && ACTIVE.includes(existing.state)) return; // the stream logs each hand-out twice
    setPost(s, sub, q, { state: "rising", activity: null, bubble: null, approvalId: null, startedAt: ts }, ts);
    log(s, e, sub, `rises for ${where}`);
    return;
  }

  if (e.type === "tool_call") {
    const act = activityFor(e.summary);
    if (agent === "brain") {
      s.warden.activity = act;
      return;
    }
    if (NOT_SOLDIERS.has(agent)) return;
    const before = s.posts.find((p) => p.agent === agent && p.questId === q)?.activity?.text; // read before setPost mutates it
    setPost(s, agent, q, { state: "working", activity: act, bubble: null }, ts);
    s.lastWorker[q] = agent;
    if (before !== act.text) log(s, e, agent, `started ${act.text} in ${where}`);
    return;
  }

  if (e.type === "error" && e.summary.startsWith("Denied:")) {
    if (NOT_SOLDIERS.has(agent)) {
      log(s, e, agent, `blocked: needs approval in ${where}`);
      return;
    }
    setPost(s, agent, q, { state: "working", activity: { icon: "blocked", text: "blocked: needs approval" } }, ts);
    s.lastWorker[q] = agent;
    log(s, e, agent, `blocked: needs approval in ${where}`);
    return;
  }

  if (e.type === "result" && !NOT_SOLDIERS.has(agent)) {
    s.lastWorker[q] = agent;
    if (/^completed\b/.test(e.summary) || /^done\b/.test(e.summary)) {
      const bubble = doneBubble(e.summary);
      setPost(s, agent, q, { state: "returning", bubble, activity: null }, ts);
      log(s, e, agent, `finished in ${where}: ${bubble}`);
    } else {
      setPost(s, agent, q, { state: "fallen", bubble: "fell", activity: null }, ts);
      log(s, e, agent, `fell in ${where} (${e.summary.replace(/:.*/, "")})`);
    }
    return;
  }

  if (e.type === "result" && agent === "brain" && e.summary.startsWith("Run ended:")) {
    const ok = /Run ended:\s*success\b/.test(e.summary);
    endQuestPosts(s, q, ok ? "returning" : "fallen", ts);
    s.warden.activity = null;
    log(s, e, null, ok ? `The run on ${where} ended.` : `The run on ${where} failed: ${e.summary.replace(/^Run ended:\s*/, "").replace(/\..*/, "")}.`);
    return;
  }

  if (e.type === "error" && agent === "runner") {
    if (FAILURE.test(e.summary)) endQuestPosts(s, q, "fallen", ts);
    log(s, e, null, `${where}: ${e.summary}`);
    return;
  }

  if (e.type === "status_change") {
    const m = /^(\w+) → (\w+)$/.exec(e.summary);
    if (m && s.quests[q]) s.quests[q] = { ...s.quests[q], status: m[2] }; // keeps the room in step between world updates
    if (m?.[2] === "fallen") endQuestPosts(s, q, "fallen", ts);
    if (m?.[2] === "awaiting_seal") log(s, e, null, `${where} needs your seal.`);
    return;
  }

  if (e.type === "approval") log(s, e, null, `${where}: ${e.summary}`);
}

function applyWorld(s: PresenceState, w: World) {
  s.now = later(s.now, w.at);
  s.quests = Object.fromEntries(w.quests.map((q) => [q.id, q]));
  s.approvals = w.approvals;
  s.running = w.running;
  // A run that ended: anyone still active on that quest goes home.
  const running = new Set(w.running.map((r) => r.questId));
  for (const p of s.posts) {
    if (ACTIVE.includes(p.state) && !running.has(p.questId)) {
      setPost(s, p.agent, p.questId, { state: "returning", bubble: p.bubble ?? "done", activity: null }, w.at);
    }
  }
}

/** Kneeling follows the approvals: the last subagent on a quest that waits for a seal kneels there. */
function deriveWaiting(s: PresenceState) {
  const pending = new Map<number, PresenceApproval>();
  for (const a of s.approvals) if (s.quests[a.quest_id]?.status === "awaiting_seal") pending.set(a.quest_id, a);
  for (const [questId, a] of pending) {
    const agent = s.lastWorker[questId];
    if (!agent) continue; // nobody worked yet (a plan approval): the seal shows on the Throne
    const p = s.posts.find((x) => x.agent === agent && x.questId === questId);
    if (p?.state === "waiting" && p.approvalId === a.id) continue;
    setPost(s, agent, questId, { state: "waiting", approvalId: a.id, bubble: null, activity: null }, s.now);
  }
  for (const p of s.posts) {
    if (p.state === "waiting" && !pending.has(p.questId)) setPost(s, p.agent, p.questId, { state: "returning", approvalId: null, bubble: "sealed" }, s.now);
  }
}

/** Drop posts that finished long enough ago (the agent is back in the pool). */
function settle(s: PresenceState) {
  const now = Date.parse(s.now);
  s.posts = s.posts.filter((p) => !((p.state === "returning" || p.state === "fallen") && now - Date.parse(p.since) > SETTLE_MS));
}

/** Pure: returns a new state. */
export function reduce(prev: PresenceState, input: PresenceInput): PresenceState {
  const s: PresenceState = structuredClone(prev);
  if (input.kind === "events") for (const e of [...input.events].sort((a, b) => a.id - b.id)) applyEvent(s, e);
  else applyWorld(s, input.world);
  deriveWaiting(s);
  settle(s);
  return s;
}

export const reduceAll = (inputs: PresenceInput[], from: PresenceState = EMPTY_PRESENCE) => inputs.reduce(reduce, from);

// ---------- Selectors (what the room draws) ----------

export type WardenState = "idle" | "planning" | "routing" | "watching";

export function wardenState(s: PresenceState, nowMs = Date.parse(s.now)): WardenState {
  if (s.warden.lastDelegateAt && nowMs - Date.parse(s.warden.lastDelegateAt) < ROUTING_MS) return "routing";
  if (!s.running.length) return "idle";
  const running = new Set(s.running.map((r) => r.questId));
  return s.posts.some((p) => ACTIVE.includes(p.state) && running.has(p.questId)) ? "watching" : "planning";
}

/** Pending approvals with nobody kneeling for them: the seal shows on the Throne. */
export function throneSeals(s: PresenceState): PresenceApproval[] {
  return s.approvals.filter((a) => s.quests[a.quest_id]?.status === "awaiting_seal" && !s.posts.some((p) => p.state === "waiting" && p.approvalId === a.id));
}

export const ORDER_STATUSES = ["war_room", "awaiting_seal", "ready", "on_quest"];
const TESTERS = new Set(["test-runner", "reviewer", "security-reviewer", "pr-test-analyzer", "e2e-runner"]);

export type OrderChip = "New" | "Planning" | "Working" | "Testing" | "Needs you" | "Ready";
export interface Order { quest: PresenceQuest; project: string; agent: string | null; chip: OrderChip }

/** Live tasks for the Orders board, oldest first. */
export function orders(s: PresenceState): Order[] {
  const running = new Set(s.running.map((r) => r.questId));
  return Object.values(s.quests)
    .filter((q) => ORDER_STATUSES.includes(q.status))
    .sort((a, b) => a.id - b.id)
    .map((q) => {
      const here = s.posts.filter((p) => p.questId === q.id && p.state !== "returning" && p.state !== "fallen").sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      const agent = here[0]?.agent ?? s.lastWorker[q.id] ?? null;
      let chip: OrderChip;
      if (q.status === "awaiting_seal") chip = "Needs you";
      else if (q.status === "war_room") chip = running.has(q.id) ? "Planning" : "New";
      else if (q.status === "ready") chip = "Ready";
      else chip = here[0] && TESTERS.has(here[0].agent) ? "Testing" : "Working";
      return { quest: q, project: projectName(q.repo_path), agent, chip };
    });
}

/** Battlegrounds: one per project with live tasks or a soldier on it, in order of first appearance. */
export function battlegrounds(s: PresenceState): { repo: string; project: string; questIds: number[] }[] {
  const out = new Map<string, { repo: string; project: string; questIds: number[] }>();
  const add = (q: PresenceQuest) => {
    const key = q.repo_path.toLowerCase().replace(/[\\/]+$/, "");
    const bg = out.get(key) ?? { repo: q.repo_path, project: projectName(q.repo_path), questIds: [] };
    if (!bg.questIds.includes(q.id)) bg.questIds.push(q.id);
    out.set(key, bg);
  };
  for (const o of orders(s)) add(o.quest);
  for (const p of s.posts) if (s.quests[p.questId]) add(s.quests[p.questId]);
  return [...out.values()];
}

/** The post an agent shows as its main body (earliest task); later ones are echoes. */
export function postsByAgent(s: PresenceState): Map<string, Post[]> {
  const m = new Map<string, Post[]>();
  for (const p of [...s.posts].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.questId - b.questId)) {
    m.set(p.agent, [...(m.get(p.agent) ?? []), p]);
  }
  return m;
}
