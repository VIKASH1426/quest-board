// Server side of presence: reads the quest log, quests, pending approvals and the runner state file.
// READ-ONLY: it never writes the database or the state file, and never asks the runner to do anything.
// Every event is cleaned (cleanEvent) before it leaves the server, so file contents never reach the browser.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { readState } from "../runner/state";
import type { QuestStore } from "../store/store";
import { cleanEvent } from "./activity";
import { ORDER_STATUSES } from "./reducer";
import type { PresenceApproval, PresenceEvent, PresenceQuest, Roster, World } from "./types";

/** The runner writes a heartbeat every 3 s; older than this, it's not running anything. Same as /api/runner. */
const ONLINE_WINDOW_MS = 15_000;
const RECENT_DAYS = 7;
const PER_QUEST_EVENTS = 200;
const LOG_EVENTS = 60;

/**
 * agent → model, from this repo's agents/*.md (the master copies; never ~/.claude), plus the brain
 * (runs on --model sonnet). Only the `name:` and `model:` frontmatter lines are read. Not via the
 * runner's loadAgents(): importing it makes the UI build trace the whole project (see Learnings).
 */
export function readRoster(dir = path.join(ROOT, "agents")): Roster {
  const out: Roster = { brain: "sonnet" };
  try {
    for (const f of readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".md"))) {
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(/*turbopackIgnore: true*/ path.join(dir, f), "utf8"))?.[1] ?? "";
      const name = /^name:\s*(\S+)/m.exec(front)?.[1];
      if (name) out[name] = /^model:\s*(\S+)/m.exec(front)?.[1] ?? "inherit";
    }
  } catch { /* no agents folder: the brain alone */ }
  return out;
}

const cleanAll = (rows: PresenceEvent[]) => rows.map(cleanEvent).filter((e): e is PresenceEvent => e !== null);

/** Quests the room shows (live ones, plus anything touched in the last week for the battleground panel), pending approvals, running quests. */
export function readWorld(store: QuestStore, now = new Date()): World {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString(); // updated_at is ISO too
  const marks = ORDER_STATUSES.map(() => "?").join(",");
  const rows = store.db.prepare(
    `SELECT id, title, repo_path, status, difficulty, updated_at FROM quests
     WHERE status IN (${marks}) OR updated_at >= ? ORDER BY id DESC LIMIT 80`,
  ).all(...ORDER_STATUSES, since) as Omit<PresenceQuest, "spent">[];
  const spent = store.spentByQuest();
  const quests = rows.map((q) => ({ ...q, spent: spent.get(q.id) ?? 0 }));
  const approvals = store.db.prepare("SELECT id, quest_id, kind FROM approvals WHERE status = 'pending' ORDER BY id").all() as PresenceApproval[];
  const st = readState();
  const online = !!st.heartbeat && now.getTime() - Date.parse(st.heartbeat) < ONLINE_WINDOW_MS;
  return { at: now.toISOString(), quests, approvals, running: online ? st.running : [] };
}

/** New events since `afterId` (raw id), cleaned. `lastId` is the highest raw id read, even if its event was dropped. */
export function readEventsAfter(store: QuestStore, afterId: number, limit = 500): { events: PresenceEvent[]; lastId: number } {
  const rows = store.db.prepare("SELECT id, quest_id, ts, agent, type, summary FROM events WHERE id > ? ORDER BY id LIMIT ?").all(afterId, limit) as PresenceEvent[];
  return { events: cleanAll(rows), lastId: rows.length ? rows[rows.length - 1].id : afterId };
}

export interface Snapshot { roster: Roster; world: World; events: PresenceEvent[]; lastId: number }

/**
 * Everything needed to rebuild the scene after a refresh: the recent log of every live quest (so the
 * reducer knows who last worked where) plus the last few events overall for the log strip.
 */
export function readSnapshot(store: QuestStore, now = new Date()): Snapshot {
  const world = readWorld(store, now);
  const live = world.quests.filter((q) => ORDER_STATUSES.includes(q.status)).map((q) => q.id);
  const byQuest = store.db.prepare("SELECT id, quest_id, ts, agent, type, summary FROM events WHERE quest_id = ? ORDER BY id DESC LIMIT ?");
  const rows = new Map<number, PresenceEvent>();
  for (const id of live) for (const r of byQuest.all(id, PER_QUEST_EVENTS) as PresenceEvent[]) rows.set(r.id, r);
  for (const r of store.db.prepare("SELECT id, quest_id, ts, agent, type, summary FROM events ORDER BY id DESC LIMIT ?").all(LOG_EVENTS) as PresenceEvent[]) rows.set(r.id, r);
  const lastId = (store.db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM events").get() as { m: number }).m;
  return { roster: readRoster(), world, events: cleanAll([...rows.values()].sort((a, b) => a.id - b.id)), lastId };
}
