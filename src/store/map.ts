// The project map (step 21): flows → quests (each with a why) → decisions, per project.
// The product manager drafts it in the PM chat; only Vikash approves it, and approving posts its quests.
// All map rules live here, so the MCP tools, the UI and the runner can't skip them (like QuestStore for quests).
import type Database from "better-sqlite3";
import { normalizeRepoPath } from "../config";
import { maskSecrets } from "./mask";
import {
  type LiveItem, MAP_FLAG_PREFIX, mapCounts, type MapItem, type MapKind, type MapLink, type MapLinkKind, type MapStatus, type MapView,
  type PmCheck, type PmMessage, type PmRole, refOf,
} from "./map-types";
import { NotFoundError, type QuestStore, RuleError } from "./store";
import type { Quest } from "./types";

export * from "./map-types";

const now = () => new Date().toISOString();

export interface NewItem { kind: MapKind; title: string; why: string; details?: string; acceptance?: string }
export type ItemPatch = Partial<Pick<MapItem, "title" | "why" | "details" | "acceptance">>;

/** What each link kind connects: serves quest → flow, uses quest → decision, depends_on quest → quest. */
const LINK_ENDS: Record<MapLinkKind, [MapKind, MapKind]> = {
  serves: ["quest", "flow"],
  uses: ["quest", "decision"],
  depends_on: ["quest", "quest"],
};

/** The PM's session for one project: the Claude session to resume, and the auto-check switch. */
export interface PmSession { project: string; session_id: string | null; last_activity: string | null; auto_check: number; export_quest_id: number | null }

export class ProjectMap {
  private db: Database.Database;
  constructor(readonly store: QuestStore) { this.db = store.db; }

  // ---------- projects ----------

  /**
   * The project key: the repo path exactly as the allowlist spells it, so "c:/x/" and "C:\x" share one map.
   * Only allowlisted repos (.env or a sealed project) can have a map: the PM reads the repo, and rule 6 applies.
   */
  project(repoPath: string): string {
    const p = normalizeRepoPath(repoPath);
    const hit = this.store.allowedRepos().find((r) => normalizeRepoPath(r) === p);
    if (!hit) throw new RuleError(`Repo "${repoPath}" is not on the allowlist (QUEST_REPO_ALLOWLIST in .env, or a sealed project).`);
    return hit;
  }

  // ---------- items ----------

  item(id: number): MapItem {
    const i = this.db.prepare("SELECT * FROM map_items WHERE id = ?").get(id) as MapItem | undefined;
    if (!i) throw new NotFoundError(`Map item ${id}`);
    return i;
  }

  items(project: string): MapItem[] {
    return this.db.prepare("SELECT * FROM map_items WHERE project = ? ORDER BY id").all(this.project(project)) as MapItem[];
  }

  links(project: string): MapLink[] {
    return this.db.prepare(
      "SELECT l.* FROM map_links l JOIN map_items i ON i.id = l.from_id WHERE i.project = ? ORDER BY l.created_at, l.from_id",
    ).all(this.project(project)) as MapLink[];
  }

  /** Every new item is a draft, and must say why it exists (anti-goal: map items nobody can trace to a reason). */
  addItem(project: string, input: NewItem): MapItem {
    const p = this.project(project);
    const title = input.title?.trim();
    const why = input.why?.trim();
    if (!title) throw new RuleError("Give the item a title.");
    if (title.length > 200) throw new RuleError("Keep the title under 200 characters.");
    if (!why) throw new RuleError("Every map item needs a why: the reason it exists, in one or two sentences.");
    if (input.acceptance?.trim() && input.kind !== "flow") throw new RuleError("Only flows have an acceptance check (\"how we'll know it works\").");
    const ts = now();
    const r = this.db.prepare(
      `INSERT INTO map_items (project, kind, title, why, details, acceptance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(p, input.kind, maskSecrets(title), maskSecrets(why), maskSecrets(input.details?.trim() ?? ""),
      input.acceptance?.trim() ? maskSecrets(input.acceptance.trim()) : null, ts, ts);
    return this.item(Number(r.lastInsertRowid));
  }

  /**
   * Change an item; it becomes a draft again until the next approval. A quest item that's already on the board
   * can't be rescoped from the map (its quest has its own plan and seal): propose a new quest instead.
   */
  updateItem(id: number, patch: ItemPatch): MapItem {
    const i = this.item(id);
    if (i.quest_id != null) throw new RuleError(`${refOf(i)} is already quest #${i.quest_id} on the board, so it can't be changed from the map. Propose a new quest instead.`);
    if (patch.why !== undefined && !patch.why.trim()) throw new RuleError("The why can't be empty.");
    if (patch.title !== undefined && !patch.title.trim()) throw new RuleError("The title can't be empty.");
    if (patch.acceptance?.trim() && i.kind !== "flow") throw new RuleError("Only flows have an acceptance check.");
    const next = {
      title: patch.title?.trim() ?? i.title,
      why: patch.why?.trim() ?? i.why,
      details: patch.details?.trim() ?? i.details,
      acceptance: patch.acceptance !== undefined ? patch.acceptance?.trim() || null : i.acceptance,
    };
    // A changed flow's old check result no longer says anything about it.
    this.db.prepare(
      `UPDATE map_items SET title = ?, why = ?, details = ?, acceptance = ?, status = 'draft', check_note = NULL, checked_at = NULL, updated_at = ? WHERE id = ?`,
    ).run(maskSecrets(next.title), maskSecrets(next.why), maskSecrets(next.details), next.acceptance ? maskSecrets(next.acceptance) : null, now(), id);
    return this.item(id);
  }

  /**
   * Remove an item (and its links). `byVikash` = from the map page, after he confirmed. The PM may only remove
   * drafts that never became quests: work that's on the board is never deleted silently.
   */
  removeItem(id: number, byVikash = false): { removed: MapItem; note: string } {
    const i = this.item(id);
    if (!byVikash && (i.quest_id != null || i.status !== "draft")) {
      throw new RuleError(`${refOf(i)} is part of the approved map${i.quest_id ? ` (quest #${i.quest_id})` : ""}. Only Vikash can remove it, on the map page.`);
    }
    this.db.prepare("DELETE FROM map_items WHERE id = ?").run(id);
    return { removed: i, note: i.quest_id ? `Quest #${i.quest_id} stays on the board; only the map item is gone.` : "Removed." };
  }

  link(fromId: number, toId: number, kind: MapLinkKind): MapLink {
    const from = this.item(fromId);
    const to = this.item(toId);
    if (from.project !== to.project) throw new RuleError("Both items must be in the same project's map.");
    if (fromId === toId) throw new RuleError("An item can't link to itself.");
    const [a, b] = LINK_ENDS[kind];
    if (from.kind !== a || to.kind !== b) throw new RuleError(`"${kind}" links a ${a} to a ${b} (got ${from.kind} → ${to.kind}).`);
    if (kind === "depends_on" && this.reaches(toId, fromId)) throw new RuleError(`That would make a loop: ${refOf(to)} already depends on ${refOf(from)}.`);
    this.db.prepare("INSERT OR IGNORE INTO map_links (from_id, to_id, kind, created_at) VALUES (?, ?, ?, ?)").run(fromId, toId, kind, now());
    return this.db.prepare("SELECT * FROM map_links WHERE from_id = ? AND to_id = ? AND kind = ?").get(fromId, toId, kind) as MapLink;
  }

  /** Remove a link. The PM may only remove draft links. */
  unlink(fromId: number, toId: number, kind: MapLinkKind, byVikash = false): void {
    const l = this.db.prepare("SELECT * FROM map_links WHERE from_id = ? AND to_id = ? AND kind = ?").get(fromId, toId, kind) as MapLink | undefined;
    if (!l) throw new NotFoundError("That link");
    if (!byVikash && l.status !== "draft") throw new RuleError("That link is part of the approved map. Only Vikash can remove it.");
    this.db.prepare("DELETE FROM map_links WHERE from_id = ? AND to_id = ? AND kind = ?").run(fromId, toId, kind);
  }

  /** Does `start` depend (directly or not) on `target`? */
  private reaches(start: number, target: number): boolean {
    const seen = new Set<number>();
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === target) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      for (const r of this.db.prepare("SELECT to_id FROM map_links WHERE from_id = ? AND kind = 'depends_on'").all(n) as { to_id: number }[]) stack.push(r.to_id);
    }
    return false;
  }

  // ---------- the live view ----------

  /** Items with their live status: a quest is done when its quest is merged; a flow when all its quests are. */
  liveItems(project: string): LiveItem[] {
    const items = this.items(project);
    const links = this.links(project);
    const quests = new Map<number, Quest>();
    for (const i of items) if (i.quest_id != null) { try { quests.set(i.quest_id, this.store.getQuest(i.quest_id)); } catch { /* deleted */ } }
    const questLive = (i: MapItem): MapStatus => (i.quest_id != null && quests.get(i.quest_id)?.status === "completed" ? "done" : i.status);
    const byId = new Map(items.map((i) => [i.id, i]));
    return items.map((i) => {
      let live: MapStatus = i.status;
      if (i.kind === "quest") live = questLive(i);
      if (i.kind === "flow" && (i.status === "approved" || i.status === "done")) {
        const serving = links.filter((l) => l.kind === "serves" && l.to_id === i.id).map((l) => byId.get(l.from_id)!).filter(Boolean);
        live = serving.length && serving.every((q) => questLive(q) === "done") ? "done" : "approved";
      }
      return { ...i, live, quest_status: i.quest_id != null ? quests.get(i.quest_id)?.status ?? null : null };
    });
  }

  view(project: string): MapView {
    const p = this.project(project);
    const items = this.liveItems(p);
    const links = this.links(p);
    return {
      project: p, items, links,
      drafts: items.filter((i) => i.status === "draft").length + links.filter((l) => l.status === "draft").length,
      autoCheck: this.session(p).auto_check === 1,
      next: this.nextQuest(p, items, links),
      checks: this.checks(p).slice(-20),
      flags: this.flags(items),
    };
  }

  /** The brain's map flags on this map's quests (from the quest log), newest first. */
  private flags(items: MapItem[]): MapView["flags"] {
    const byQuest = new Map(items.filter((i) => i.quest_id != null).map((i) => [i.quest_id!, i.id]));
    if (!byQuest.size) return [];
    const rows = this.db.prepare(
      `SELECT quest_id, summary, ts FROM events WHERE substr(summary, 1, ?) = ? AND quest_id IN (${[...byQuest.keys()].map(() => "?").join(",")}) ORDER BY id DESC LIMIT 20`,
    ).all(MAP_FLAG_PREFIX.length, MAP_FLAG_PREFIX, ...byQuest.keys()) as { quest_id: number; summary: string; ts: string }[];
    return rows.map((r) => ({ questId: r.quest_id, itemId: byQuest.get(r.quest_id)!, text: r.summary.slice(MAP_FLAG_PREFIX.length).trim(), ts: r.ts }));
  }

  /** The board's "next by the map" line (step 21.6): one suggestion per project that has posted map quests. */
  suggestions(): { project: string; next: NonNullable<MapView["next"]> }[] {
    const projects = (this.db.prepare("SELECT DISTINCT project FROM map_items WHERE quest_id IS NOT NULL").all() as { project: string }[]).map((r) => r.project);
    return projects.filter((p) => this.store.isRepoAllowed(p))
      .map((p) => ({ project: p, next: this.nextQuest(p) }))
      .filter((s): s is { project: string; next: NonNullable<MapView["next"]> } => s.next != null);
  }

  // ---------- approval ----------

  /** What approving would do, plus anything that blocks it. */
  summary(project: string): { flows: number; quests: number; decisions: number; toPost: number; drafts: number; problems: string[] } {
    const items = this.items(project);
    const links = this.links(project);
    const of = (k: MapKind) => items.filter((i) => i.kind === k);
    const problems: string[] = [];
    if (!of("flow").length) problems.push("The map has no flows yet. A flow says what a person does, step by step.");
    for (const f of of("flow")) if (!f.acceptance) problems.push(`${refOf(f)} "${f.title}" has no "how we'll know it works" check.`);
    for (const q of of("quest")) {
      if (!links.some((l) => l.kind === "serves" && l.from_id === q.id)) problems.push(`${refOf(q)} "${q.title}" doesn't serve any flow, so nobody could say why it's needed.`);
    }
    return {
      flows: of("flow").length, quests: of("quest").length, decisions: of("decision").length,
      toPost: of("quest").filter((q) => q.quest_id == null).length,
      drafts: items.filter((i) => i.status === "draft").length + links.filter((l) => l.status === "draft").length,
      problems,
    };
  }

  /**
   * Vikash approves the map (UI only; no MCP tool can). Drafts become approved, and every quest item that isn't on
   * the board yet becomes a quest on the Notice Board, with its why and the flows' checks in the description.
   * Dependencies set the priority: a quest with nothing before it gets 1, the next layer 2, and so on (max 5).
   */
  approve(project: string, actor = "vikash"): { posted: Quest[]; summary: ReturnType<ProjectMap["summary"]> } {
    const p = this.project(project);
    const summary = this.summary(p);
    if (summary.problems.length) throw new RuleError(`The map isn't ready to approve:\n- ${summary.problems.join("\n- ")}`);
    if (!summary.drafts && !summary.toPost) throw new RuleError("Nothing to approve: the map has no changes since you last approved it.");
    return this.db.transaction(() => {
      const items = this.items(p);
      const links = this.links(p);
      const ts = now();
      // A checked flow that gets a new quest isn't "checked" any more: it goes back to approved.
      const newQuests = new Set(items.filter((i) => i.kind === "quest" && i.quest_id == null).map((i) => i.id));
      const flowsWithNew = new Set(links.filter((l) => l.kind === "serves" && newQuests.has(l.from_id)).map((l) => l.to_id));
      for (const i of items) {
        const reset = i.kind === "flow" && flowsWithNew.has(i.id) && (i.status === "checked_ok" || i.status === "checked_fail");
        if (i.status === "draft" || reset) this.db.prepare("UPDATE map_items SET status = 'approved', updated_at = ? WHERE id = ?").run(ts, i.id);
      }
      this.db.prepare("UPDATE map_links SET status = 'approved' WHERE status = 'draft' AND from_id IN (SELECT id FROM map_items WHERE project = ?)").run(p);

      const depth = this.depths(items, links);
      const posted: Quest[] = [];
      for (const i of items.filter((x) => newQuests.has(x.id)).sort((a, b) => depth.get(a.id)! - depth.get(b.id)! || a.id - b.id)) {
        const quest = this.store.createQuest({
          title: i.title, repo_path: p, priority: Math.min(5, 1 + depth.get(i.id)!), description: this.questBrief(i, items, links),
        }, actor);
        this.store.addEvent(quest.id, { agent: actor, type: "status_change", summary: `Posted from the approved project map (${refOf(i)}).` });
        this.db.prepare("UPDATE map_items SET quest_id = ? WHERE id = ?").run(quest.id, i.id);
        i.quest_id = quest.id; // later briefs in this loop say "Comes after … (quest #N)"
        posted.push(quest);
      }
      this.addMessage(p, "note", `Map approved by Vikash: ${mapCounts(summary)}.` +
        (posted.length ? ` Posted to the Notice Board: ${posted.map((q) => `#${q.id}`).join(", ")}.` : ""));
      return { posted, summary };
    })();
  }

  /** How deep each quest sits in the depends_on chain (0 = depends on nothing). Links are loop-free (link() refuses loops). */
  private depths(items: MapItem[], links: MapLink[]): Map<number, number> {
    const memo = new Map<number, number>();
    const deps = (id: number) => links.filter((l) => l.kind === "depends_on" && l.from_id === id).map((l) => l.to_id);
    const d = (id: number): number => {
      if (memo.has(id)) return memo.get(id)!;
      const v = deps(id).length ? 1 + Math.max(...deps(id).map(d)) : 0;
      memo.set(id, v);
      return v;
    };
    for (const i of items) if (i.kind === "quest") d(i.id);
    return memo;
  }

  /** The quest's description: what, why, the flows it serves (with their checks), decisions, order. */
  questBrief(i: MapItem, items: MapItem[], links: MapLink[]): string {
    const byId = new Map(items.map((x) => [x.id, x]));
    const to = (kind: MapLinkKind) => links.filter((l) => l.kind === kind && l.from_id === i.id).map((l) => byId.get(l.to_id)).filter((x): x is MapItem => !!x);
    const lines = [
      ...(i.details ? [i.details, ""] : []),
      `Why: ${i.why}`,
      "",
      ...to("serves").map((f) => `Serves flow ${refOf(f)} "${f.title}". How we'll know it works: ${f.acceptance ?? "(not written yet)"}`),
      ...to("uses").map((d) => `Uses decision ${refOf(d)} "${d.title}": ${d.details || d.why}`),
      ...to("depends_on").map((q) => `Comes after ${refOf(q)} "${q.title}"${q.quest_id ? ` (quest #${q.quest_id})` : ""}.`),
      "",
      `From the approved project map (${refOf(i)}). The map says what to build and why; your plan decides how. ` +
        "If the map turns out to be wrong or impossible, flag it with map_flag instead of working around it.",
    ];
    return lines.join("\n");
  }

  // ---------- the brain as scrum master (step 21.6) ----------

  /**
   * The quest to do next, by the map: posted but not started (still on the Notice Board), every quest it depends on
   * merged, then by priority and age. Code, not an AI call: it's the same answer every time, and free.
   */
  nextQuest(project: string, items = this.liveItems(project), links = this.links(project)): MapView["next"] {
    const byId = new Map(items.map((i) => [i.id, i]));
    const candidates = items.filter((i) => i.kind === "quest" && i.quest_id != null && i.quest_status === "notice_board")
      .filter((i) => links.filter((l) => l.kind === "depends_on" && l.from_id === i.id).every((l) => byId.get(l.to_id)?.live === "done"))
      .map((i) => ({ i, q: this.store.getQuest(i.quest_id!) }))
      .sort((a, b) => a.q.priority - b.q.priority || a.q.id - b.q.id);
    const pick = candidates[0];
    if (!pick) return null;
    const flows = links.filter((l) => l.kind === "serves" && l.from_id === pick.i.id).map((l) => byId.get(l.to_id)?.title).filter(Boolean);
    const deps = links.filter((l) => l.kind === "depends_on" && l.from_id === pick.i.id).length;
    return {
      questId: pick.q.id, itemId: pick.i.id, title: pick.q.title,
      why: `${deps ? "Everything it depends on is merged" : "Nothing has to come before it"}, and it serves ${flows.map((f) => `"${f}"`).join(", ") || "the map"}.`,
    };
  }

  /**
   * The brain says the map is wrong or impossible (it can't change the map itself). Logged on the quest and posted
   * in the project's PM chat, so the PM and Vikash see it.
   */
  flag(questId: number, text: string, actor = "brain"): PmMessage {
    const q = this.store.getQuest(questId);
    const t = text.trim();
    if (!t) throw new RuleError("Say what's wrong with the map.");
    const item = this.db.prepare("SELECT * FROM map_items WHERE quest_id = ?").get(questId) as MapItem | undefined;
    this.store.addEvent(questId, { agent: actor, type: "result", summary: `${MAP_FLAG_PREFIX} ${t}` });
    return this.addMessage(this.project(q.repo_path), "flag", `Quest #${q.id}${item ? ` (${refOf(item)})` : ""} "${q.title}": ${t}`);
  }

  // ---------- PM chat messages and session ----------

  addMessage(project: string, role: PmRole, text: string, costUsd: number | null = null): PmMessage {
    const r = this.db.prepare("INSERT INTO pm_messages (project, role, text, cost_usd_est, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(this.project(project), role, maskSecrets(text), costUsd, now());
    return this.db.prepare("SELECT * FROM pm_messages WHERE id = ?").get(r.lastInsertRowid) as PmMessage;
  }

  messages(project: string, afterId = 0): PmMessage[] {
    return this.db.prepare("SELECT * FROM pm_messages WHERE project = ? AND id > ? ORDER BY id").all(this.project(project), afterId) as PmMessage[];
  }

  session(project: string): PmSession {
    const p = this.project(project);
    this.db.prepare("INSERT OR IGNORE INTO pm_sessions (project) VALUES (?)").run(p);
    return this.db.prepare("SELECT * FROM pm_sessions WHERE project = ?").get(p) as PmSession;
  }

  touchSession(project: string, sessionId: string | null): void {
    this.session(project);
    this.db.prepare("UPDATE pm_sessions SET session_id = COALESCE(?, session_id), last_activity = ? WHERE project = ?").run(sessionId, now(), this.project(project));
  }

  /** Forget the Claude session (it can't be resumed, or Vikash starts the conversation over). Messages stay. */
  clearSession(project: string): void {
    this.session(project);
    this.db.prepare("UPDATE pm_sessions SET session_id = NULL WHERE project = ?").run(this.project(project));
  }

  setAutoCheck(project: string, on: boolean): void {
    this.session(project);
    this.db.prepare("UPDATE pm_sessions SET auto_check = ? WHERE project = ?").run(on ? 1 : 0, this.project(project));
  }

  setExportQuest(project: string, questId: number | null): void {
    this.session(project);
    this.db.prepare("UPDATE pm_sessions SET export_quest_id = ? WHERE project = ?").run(questId, this.project(project));
  }

  // ---------- PM checks (step 21.7) ----------

  checks(project: string): PmCheck[] {
    return this.db.prepare("SELECT * FROM pm_checks WHERE project = ? ORDER BY id").all(this.project(project)) as PmCheck[];
  }

  check(id: number): PmCheck {
    const c = this.db.prepare("SELECT * FROM pm_checks WHERE id = ?").get(id) as PmCheck | undefined;
    if (!c) throw new NotFoundError(`Check ${id}`);
    return c;
  }

  /** Queue a check of one flow (or the whole project, flowId = null). The runner runs it. One queued check per target. */
  queueCheck(project: string, flowId: number | null, trigger: "auto" | "manual"): PmCheck {
    const p = this.project(project);
    if (flowId != null) {
      const f = this.item(flowId);
      if (f.kind !== "flow" || f.project !== p) throw new RuleError("Only a flow of this project can be checked.");
      if (f.status === "draft") throw new RuleError(`${refOf(f)} is still a draft. Approve the map first.`);
    } else if (!this.items(p).some((i) => i.kind === "flow" && i.status !== "draft")) {
      throw new RuleError("The map has no approved flows to check yet.");
    }
    const open = this.db.prepare("SELECT * FROM pm_checks WHERE project = ? AND flow_id IS ? AND status IN ('queued', 'running')").get(p, flowId) as PmCheck | undefined;
    if (open) return open;
    const r = this.db.prepare("INSERT INTO pm_checks (project, flow_id, trigger, created_at) VALUES (?, ?, ?, ?)").run(p, flowId, trigger, now());
    return this.check(Number(r.lastInsertRowid));
  }

  /**
   * Flows that just became done (all their quests merged) in projects with auto-check on, and haven't been
   * checked since. Each is queued once: a check row newer than the flow's last change means "already handled".
   */
  queueAutoChecks(): PmCheck[] {
    const projects = (this.db.prepare("SELECT DISTINCT project FROM map_items WHERE kind = 'flow'").all() as { project: string }[]).map((r) => r.project);
    const queued: PmCheck[] = [];
    for (const p of projects) {
      if (!this.store.isRepoAllowed(p) || this.session(p).auto_check !== 1) continue;
      const items = this.liveItems(p);
      const links = this.links(p);
      for (const f of items.filter((i) => i.kind === "flow" && i.live === "done")) {
        // "Done since": the flow's own last change, or its last quest being merged, whichever is later.
        const merged = links.filter((l) => l.kind === "serves" && l.to_id === f.id)
          .map((l) => items.find((i) => i.id === l.from_id)?.quest_id).filter((id): id is number => id != null)
          .map((id) => this.store.getQuest(id).updated_at);
        const since = [f.updated_at, ...merged].sort().at(-1)!;
        const handled = this.db.prepare("SELECT 1 FROM pm_checks WHERE flow_id = ? AND created_at >= ?").get(f.id, since);
        if (!handled) queued.push(this.queueCheck(p, f.id, "auto"));
      }
    }
    return queued;
  }

  /** All queued checks, oldest first (the runner skips repos that already have a run). */
  queuedChecks(): PmCheck[] {
    return this.db.prepare("SELECT * FROM pm_checks WHERE status = 'queued' ORDER BY id").all() as PmCheck[];
  }

  nextQueuedCheck(): PmCheck | null {
    return (this.db.prepare("SELECT * FROM pm_checks WHERE status = 'queued' ORDER BY id LIMIT 1").get() as PmCheck | undefined) ?? null;
  }

  startCheck(id: number): PmCheck {
    this.db.prepare("UPDATE pm_checks SET status = 'running' WHERE id = ? AND status = 'queued'").run(id);
    return this.check(id);
  }

  finishCheck(id: number, ok: boolean, summary: string, costUsd: number | null): PmCheck {
    this.db.prepare("UPDATE pm_checks SET status = ?, summary = ?, cost_usd_est = ?, finished_at = ? WHERE id = ?")
      .run(ok ? "done" : "failed", maskSecrets(summary), costUsd, now(), id);
    return this.check(id);
  }

  /** The PM's verdict on one flow: ✔ works, ✘ broken (with what it saw), ? couldn't check (status unchanged). */
  recordCheckResult(flowId: number, result: "works" | "broken" | "unknown", note: string): MapItem {
    const f = this.item(flowId);
    if (f.kind !== "flow") throw new RuleError(`${refOf(f)} isn't a flow.`);
    if (f.status === "draft") throw new RuleError(`${refOf(f)} is a draft; only approved flows are checked.`);
    const status = result === "works" ? "checked_ok" : result === "broken" ? "checked_fail" : f.status;
    // updated_at stays: it marks when the flow last changed, which the auto-check uses.
    this.db.prepare("UPDATE map_items SET status = ?, check_note = ?, checked_at = ? WHERE id = ?")
      .run(status, maskSecrets(`${result === "works" ? "✔" : result === "broken" ? "✘" : "?"} ${note.trim()}`), now(), flowId);
    return this.item(flowId);
  }

  /** On ✘ the PM proposes a fix quest: a draft that serves the broken flow. Vikash approves it before it's posted. */
  proposeFix(flowId: number, input: { title: string; why: string; details?: string }): MapItem {
    const f = this.item(flowId);
    if (f.kind !== "flow") throw new RuleError(`${refOf(f)} isn't a flow.`);
    const q = this.addItem(f.project, { kind: "quest", ...input });
    this.link(q.id, f.id, "serves");
    return q;
  }
}

/** The project of a map item, for scope checks. */
export const sameProject = (a: string, b: string) => normalizeRepoPath(a) === normalizeRepoPath(b);
