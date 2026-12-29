// All reads and writes go through here, so the rules (transitions, masking, allowlist) live in one place.
// The MCP server, the runner and the UI all use this class.
import type Database from "better-sqlite3";
import { allowedRepos, isRepoAllowed as isEnvAllowed, normalizeRepoPath } from "../config";
import { baseBudget, BUDGET_RAISED_PREFIX, questBudget, usd } from "./budget";
import { maskSecrets } from "./mask";
import { canTransition, TransitionError } from "./transitions";
import type {
  AgentName, Approval, ApprovalKind, Difficulty, EventType, Project, Quest, QuestEvent, Status, Tokens,
} from "./types";

const now = () => new Date().toISOString();

/** Quest-log prefix for Vikash's change requests (step 14.3), and how many he may make per quest. */
export const CHANGES_PREFIX = "Changes requested:";
export const MAX_CHANGE_REQUESTS = 2;

// Column names are put into SQL text, so only these exact names are ever accepted.
const PATCHABLE = new Set([
  "title", "description", "priority", "difficulty", "plan", "status", "report",
  "session_id", "worktree_path", "branch", "attempts", "review_loops", "assigned_agent",
]);

export class NotFoundError extends Error {
  constructor(what: string) { super(`${what} not found.`); this.name = "NotFoundError"; }
}
export class RuleError extends Error {
  constructor(msg: string) { super(msg); this.name = "RuleError"; }
}

export interface NewQuest {
  title: string;
  description?: string;
  repo_path: string;
  priority?: number;
  difficulty?: Difficulty;
  parent_id?: number;
  needs_browser?: boolean;
}

/** Fields anyone may change. Status goes through transition checks. */
export interface QuestPatch {
  title?: string;
  description?: string;
  priority?: number;
  difficulty?: Difficulty | null;
  plan?: string | null;
  status?: Status;
  report?: string | null;
}

/** Extra fields only the runner sets (never exposed to the brain over MCP). */
export interface RunnerPatch extends QuestPatch {
  session_id?: string | null;
  worktree_path?: string | null;
  branch?: string | null;
  attempts?: number;
  review_loops?: number;
  assigned_agent?: AgentName | null;
}

export interface NewEvent {
  agent: string;
  type: EventType;
  summary: string;
  cost_usd_est?: number | null;
  duration_ms?: number | null;
  tokens?: Tokens | null;
}

/**
 * An approved action is added to --allowedTools exactly as written, so it must be narrow.
 * Allowed: "Bash(git push origin quest/12)", "WebFetch(domain:example.com)".
 * Rejected: bare tools ("Bash"), wildcards ("Bash(npm:*)"), or anything that isn't Tool(args).
 */
export function validateToolRule(rule: string): void {
  const m = /^([A-Za-z][A-Za-z0-9_]*)\((.+)\)$/s.exec(rule.trim());
  if (!m) throw new RuleError(`Tool rule must look like Tool(exact args), e.g. "Bash(npm install zod)". Got "${rule}".`);
  if (m[2].includes("*")) throw new RuleError(`Tool rule must not contain wildcards (*): ask for the exact command. Got "${rule}".`);
  if (/[\r\n]/.test(m[2])) throw new RuleError("Tool rule must be a single line.");
}

/** The first quest's text: Vikash's answers plus what each doc needs (his NEW-PROJECT skill, as a quest). */
export function firstQuestBrief(p: Pick<Project, "what" | "who" | "done">): string {
  return [
    "A new project founded on the Quest Board. Turn Vikash's answers into the project docs, replacing the TODOs in docs/.",
    "",
    `What it does: ${p.what}`,
    `Who it's for: ${p.who}`,
    `What "done" looks like: ${p.done}`,
    "",
    "- docs/usecase.md: what it does, who it's for, what done looks like (expand the answers, don't invent features).",
    "- docs/stack.md: a stack of free tools only (open source, or free with no credit card), one line on why for each. Note free-tier limits. Mark versions \"pin at install\" unless you checked them in the project.",
    "- docs/architecture.md: a simple text diagram of how the parts connect, and a Decisions section with why this stack.",
    "- docs/plan.md: a checklist of small steps, each one fitting in one session.",
    "",
    "Docs only: no code, no installs. Put the proposed stack in your plan so Vikash approves it with the plan. Delegate the writing to the scribe.",
  ].join("\n");
}

export class QuestStore {
  constructor(readonly db: Database.Database) {}

  // ---------- allowlist ----------

  /** The one allowlist check: repos in .env, plus projects Vikash has sealed in the UI. */
  isRepoAllowed(repoPath: string): boolean {
    if (isEnvAllowed(repoPath)) return true;
    const p = normalizeRepoPath(repoPath);
    return this.listProjects().some((x) => x.status === "sealed" && normalizeRepoPath(x.path) === p);
  }

  /** For the quest wizard: the .env list, then sealed projects. */
  allowedRepos(): string[] {
    const env = allowedRepos();
    const seen = new Set(env.map(normalizeRepoPath));
    const sealed = this.listProjects().filter((x) => x.status === "sealed" && !seen.has(normalizeRepoPath(x.path)));
    return [...env, ...sealed.map((x) => x.path)];
  }

  // ---------- projects (no MCP tool touches these: only the UI can add or seal) ----------

  addProject(input: Omit<Project, "id" | "status" | "first_quest_id" | "created_at" | "sealed_at" | "discuss_first"> & { discuss_first?: boolean }): Project {
    const r = this.db.prepare(
      `INSERT INTO projects (name, path, what, who, done, commit_sha, discuss_first, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(input.name, input.path, maskSecrets(input.what), maskSecrets(input.who), maskSecrets(input.done), input.commit_sha, input.discuss_first ? 1 : 0, now());
    return this.getProject(Number(r.lastInsertRowid));
  }

  getProject(id: number): Project {
    const p = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Project | undefined;
    if (!p) throw new NotFoundError(`Project ${id}`);
    return p;
  }

  listProjects(): Project[] {
    return this.db.prepare("SELECT * FROM projects ORDER BY id DESC").all() as Project[];
  }

  /**
   * Vikash's seal: the project joins the allowlist and its first quest goes on the Notice Board.
   * "Discuss it first" (step 21): no quest yet; his answers open the PM chat instead, and the approved map posts the quests.
   */
  sealProject(id: number, actor = "vikash"): { project: Project; quest: Quest | null } {
    return this.db.transaction(() => {
      const p = this.getProject(id);
      if (p.status !== "awaiting_seal") throw new RuleError(`Project "${p.name}" is already sealed.`);
      this.db.prepare("UPDATE projects SET status = 'sealed', sealed_at = ? WHERE id = ?").run(now(), id);
      if (p.discuss_first) {
        // The map key is the allowlist's spelling of the path (an .env entry can spell it differently).
        const key = this.allowedRepos().find((r) => normalizeRepoPath(r) === normalizeRepoPath(p.path)) ?? p.path;
        this.db.prepare("INSERT INTO pm_messages (project, role, text, created_at) VALUES (?, 'note', ?, ?)").run(key, maskSecrets(
          `Vikash founded "${p.name}" and wants to discuss it with you before any quest is posted. His answers:\n` +
          `What it does: ${p.what}\nWho it's for: ${p.who}\nWhat "done" looks like: ${p.done}`), now());
        return { project: this.getProject(id), quest: null };
      }
      const quest = this.createQuest({
        title: `Write the project docs for ${p.name}`,
        repo_path: p.path,
        description: firstQuestBrief(p),
      }, actor);
      this.addEvent(quest.id, { agent: actor, type: "approval", summary: `Sealed new project "${p.name}": agents may now work in ${p.path}` });
      this.db.prepare("UPDATE projects SET first_quest_id = ? WHERE id = ?").run(quest.id, id);
      return { project: this.getProject(id), quest };
    })();
  }

  /** Quests whose repo is this path (any status). */
  questsForRepo(repoPath: string): Quest[] {
    const p = normalizeRepoPath(repoPath);
    return (this.db.prepare("SELECT * FROM quests ORDER BY id").all() as Quest[]).filter((q) => normalizeRepoPath(q.repo_path) === p);
  }

  /**
   * Remove a founded project (step 14.5): it leaves the allowlist (its row is deleted). Refused while any of
   * its quests is still active. Its finished quests stay as history. The folder is NOT touched here.
   */
  removeProject(id: number): Project {
    return this.db.transaction(() => {
      const p = this.getProject(id);
      const active = this.questsForRepo(p.path).filter((q) => q.status !== "completed" && q.status !== "fallen");
      if (active.length) {
        throw new RuleError(`Project "${p.name}" still has active quests (${active.map((q) => `#${q.id}`).join(", ")}). Finish or abandon them first.`);
      }
      this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
      return p;
    })();
  }

  // ---------- quests ----------

  createQuest(input: NewQuest, actor = "vikash"): Quest {
    if (!input.title.trim()) throw new RuleError("Title is required.");
    if (!this.isRepoAllowed(input.repo_path)) {
      throw new RuleError(`Repo "${input.repo_path}" is not on the allowlist (QUEST_REPO_ALLOWLIST in .env, or a sealed project).`);
    }
    if (input.parent_id != null) this.getQuest(input.parent_id); // throws if missing
    const ts = now();
    const id = this.db.transaction(() => {
      const r = this.db.prepare(
        `INSERT INTO quests (title, description, repo_path, priority, difficulty, parent_id, needs_browser, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        maskSecrets(input.title.trim()), maskSecrets(input.description ?? ""), input.repo_path,
        input.priority ?? 3, input.difficulty ?? null, input.parent_id ?? null, input.needs_browser ? 1 : 0, ts, ts,
      );
      const id = Number(r.lastInsertRowid);
      this.addEvent(id, { agent: actor, type: "status_change", summary: "Quest posted on the Notice Board" });
      return id;
    })();
    return this.getQuest(id);
  }

  getQuest(id: number): Quest {
    const q = this.db.prepare("SELECT * FROM quests WHERE id = ?").get(id) as Quest | undefined;
    if (!q) throw new NotFoundError(`Quest ${id}`);
    return q;
  }

  listQuests(filter: { status?: Status; parent_id?: number; limit?: number } = {}): Quest[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.status) { where.push("status = ?"); args.push(filter.status); }
    if (filter.parent_id != null) { where.push("parent_id = ?"); args.push(filter.parent_id); }
    const sql = `SELECT * FROM quests ${where.length ? "WHERE " + where.join(" AND ") : ""}
                 ORDER BY priority ASC, id ASC LIMIT ?`;
    return this.db.prepare(sql).all(...args, filter.limit ?? 200) as Quest[];
  }

  /**
   * Search all quests (step 17.4), newest first. Text matches title, description or the final report (case-insensitive,
   * `%` and `_` in the text are literal). Filters are exact. Capped at `limit` (default 100, max 500).
   */
  searchQuests(f: { q?: string; status?: Status; difficulty?: Difficulty | "unranked"; repo?: string; limit?: number } = {}): Quest[] {
    const where: string[] = [];
    const args: unknown[] = [];
    const text = f.q?.trim();
    if (text) {
      const idMatch = /^#?(\d+)$/.exec(text);
      const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(`(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR COALESCE(report, '') LIKE ? ESCAPE '\\'${idMatch ? " OR id = ?" : ""})`);
      args.push(like, like, like, ...(idMatch ? [Number(idMatch[1])] : []));
    }
    if (f.status) { where.push("status = ?"); args.push(f.status); }
    if (f.difficulty === "unranked") where.push("difficulty IS NULL");
    else if (f.difficulty) { where.push("difficulty = ?"); args.push(f.difficulty); }
    const limit = Math.min(Math.max(1, f.limit ?? 100), 500);
    const rows = this.db.prepare(`SELECT * FROM quests ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC`)
      .all(...args) as Quest[];
    // Repo paths are compared normalised ("c:/x/" = "C:\x"), which SQL can't do, so that filter runs here.
    const repo = f.repo ? normalizeRepoPath(f.repo) : null;
    return (repo ? rows.filter((q) => normalizeRepoPath(q.repo_path) === repo) : rows).slice(0, limit);
  }

  /** Update fields; a status change is checked against the state machine and logged. */
  updateQuest(id: number, patch: RunnerPatch, actor = "vikash"): Quest {
    return this.db.transaction(() => {
      const q = this.getQuest(id);
      if (patch.status && patch.status !== q.status) {
        if (!canTransition(q.status, patch.status)) throw new TransitionError(q.status, patch.status);
        this.addEvent(id, { agent: actor, type: "status_change", summary: `${q.status} → ${patch.status}` });
      }
      if (patch.priority != null && (patch.priority < 1 || patch.priority > 5)) {
        throw new RuleError("Priority must be 1 (highest) to 5.");
      }
      const textFields = new Set(["title", "description", "plan", "report"]);
      const sets: string[] = [];
      const args: unknown[] = [];
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        if (!PATCHABLE.has(k)) throw new RuleError(`Field "${k}" cannot be updated.`);
        sets.push(`${k} = ?`);
        args.push(textFields.has(k) && typeof v === "string" ? maskSecrets(v) : v);
      }
      if (sets.length) {
        sets.push("updated_at = ?");
        this.db.prepare(`UPDATE quests SET ${sets.join(", ")} WHERE id = ?`).run(...args, now(), id);
      }
      return this.getQuest(id);
    })();
  }

  /**
   * Record who is working on the quest. In runner runs the delegation itself is logged from the
   * stream (the real Agent call), so this only logs when there's no runner (interactive use).
   */
  assignQuest(id: number, agent: AgentName, note: string, actor = "brain", log = true): Quest {
    return this.db.transaction(() => {
      this.updateQuest(id, { assigned_agent: agent }, actor);
      if (log) this.addEvent(id, { agent: actor, type: "delegate", summary: `→ ${agent}: ${note}` });
      return this.getQuest(id);
    })();
  }

  /** The brain's final report. "passed" = Trial complete (waits for Vikash to merge). */
  completeQuest(id: number, report: string, outcome: "passed" | "needs_attention", actor = "brain"): Quest {
    return this.db.transaction(() => {
      const q = this.getQuest(id);
      const target: Status = outcome === "passed" ? "trial" : "awaiting_seal";
      this.updateQuest(id, { report, status: q.status === target ? undefined : target }, actor);
      this.addEvent(id, {
        agent: actor, type: "result",
        summary: outcome === "passed" ? "Trial complete. Awaiting your merge." : "Needs your attention: see report",
      });
      return this.getQuest(id);
    })();
  }

  // ---------- budget (step 13.1) ----------

  /** est. USD this quest has used so far, over all its runs (from the quest log). */
  questSpent(id: number): number {
    const r = this.db.prepare("SELECT COALESCE(SUM(cost_usd_est), 0) AS s FROM events WHERE quest_id = ?").get(id) as { s: number };
    return r.s;
  }

  /** est. USD per quest, for every quest that has spent anything (one query, for the board). */
  spentByQuest(): Map<number, number> {
    const rows = this.db.prepare("SELECT quest_id, SUM(cost_usd_est) AS s FROM events WHERE cost_usd_est IS NOT NULL GROUP BY quest_id").all() as { quest_id: number; s: number }[];
    return new Map(rows.map((r) => [r.quest_id, r.s]));
  }

  /**
   * est. USD used since a moment (e.g. local midnight, for the daily budget): all quests, plus the product
   * manager's chat turns and checks (step 21), which aren't quests but use the same plan.
   */
  spentSince(from: Date): number {
    const r = this.db.prepare(
      `SELECT (SELECT COALESCE(SUM(cost_usd_est), 0) FROM events WHERE ts >= @t)
            + (SELECT COALESCE(SUM(cost_usd_est), 0) FROM pm_messages WHERE created_at >= @t)
            + (SELECT COALESCE(SUM(cost_usd_est), 0) FROM pm_checks WHERE created_at >= @t) AS s`,
    ).get({ t: from.toISOString() }) as { s: number };
    return r.s;
  }

  /** Budget, spent and what's left, for the UI. */
  budgetInfo(id: number): { total: number; spent: number; left: number; raiseBy: number } {
    const q = this.getQuest(id);
    const total = questBudget(q.difficulty, q.budget_extra_usd);
    const spent = this.questSpent(id);
    return { total, spent, left: total - spent, raiseBy: baseBudget(q.difficulty) };
  }

  /**
   * Vikash's "Raise budget and continue": adds one base budget for the quest's difficulty and hands the
   * quest back to the runner. Back to Ready if a plan was sealed, otherwise back to the War Room to finish planning.
   */
  raiseBudget(id: number, actor = "vikash"): Quest {
    return this.db.transaction(() => {
      const q = this.getQuest(id);
      if (q.status !== "awaiting_seal") throw new RuleError("Only a quest that's waiting for you can get more budget.");
      const approvals = this.listApprovals(id);
      if (approvals.some((a) => a.status === "pending")) throw new RuleError("This quest has a pending request. Seal or deny it first.");
      const add = baseBudget(q.difficulty);
      this.db.prepare("UPDATE quests SET budget_extra_usd = budget_extra_usd + ? WHERE id = ?").run(add, id);
      const total = questBudget(q.difficulty, q.budget_extra_usd + add);
      this.addEvent(id, { agent: actor, type: "approval", summary: `${BUDGET_RAISED_PREFIX} by ${usd(add)} (quest budget now ${usd(total)}). Continue.` });
      const planSealed = approvals.some((a) => a.kind === "plan" && a.status === "approved");
      return this.updateQuest(id, { status: planSealed ? "ready" : "war_room" }, actor);
    })();
  }

  /**
   * Vikash's "Request changes" on a finished quest (step 14.3): his comment goes in the log and the quest goes
   * back to Ready, so the runner resumes the same session with it. Capped at MAX_CHANGE_REQUESTS per quest.
   */
  requestChanges(id: number, comment: string, actor = "vikash"): Quest {
    return this.db.transaction(() => {
      const q = this.getQuest(id);
      if (q.status !== "trial" || !q.report) throw new RuleError("You can ask for changes once the quest has passed the Trial.");
      const text = comment.trim();
      if (!text) throw new RuleError("Write what you'd like changed.");
      if (text.length > 4000) throw new RuleError("Keep the comment under 4000 characters.");
      const used = this.countEvents(id, CHANGES_PREFIX);
      if (used >= MAX_CHANGE_REQUESTS) {
        throw new RuleError(`You've already asked for changes ${MAX_CHANGE_REQUESTS} times on this quest (the cap). Merge it, reject it, or finish it yourself.`);
      }
      this.addEvent(id, { agent: actor, type: "approval", summary: `${CHANGES_PREFIX} ${text}` });
      return this.updateQuest(id, { status: "ready" }, actor);
    })();
  }

  /** How many events start with `prefix`. */
  countEvents(questId: number, prefix: string): number {
    return (this.db.prepare("SELECT COUNT(*) n FROM events WHERE quest_id = ? AND substr(summary, 1, ?) = ?")
      .get(questId, prefix.length, prefix) as { n: number }).n;
  }

  /** The newest event whose summary starts with `prefix`, or null. */
  lastEventWith(questId: number, prefix: string): QuestEvent | null {
    return (this.db.prepare("SELECT * FROM events WHERE quest_id = ? AND substr(summary, 1, ?) = ? ORDER BY id DESC LIMIT 1")
      .get(questId, prefix.length, prefix) as QuestEvent | undefined) ?? null;
  }

  /** id of the newest event whose summary starts with `prefix` (0 if none). */
  lastEventId(questId: number, prefix: string): number {
    const r = this.db.prepare("SELECT MAX(id) AS id FROM events WHERE quest_id = ? AND substr(summary, 1, ?) = ?")
      .get(questId, prefix.length, prefix) as { id: number | null };
    return r.id ?? 0;
  }

  // ---------- events (quest log) ----------

  addEvent(questId: number, e: NewEvent): QuestEvent {
    const r = this.db.prepare(
      `INSERT INTO events (quest_id, ts, agent, type, summary, cost_usd_est, duration_ms,
                           tokens_in, tokens_out, tokens_cache_read, tokens_cache_write) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      questId, now(), e.agent, e.type, maskSecrets(e.summary), e.cost_usd_est ?? null, e.duration_ms ?? null,
      e.tokens?.in ?? null, e.tokens?.out ?? null, e.tokens?.cacheRead ?? null, e.tokens?.cacheWrite ?? null,
    );
    return this.db.prepare("SELECT * FROM events WHERE id = ?").get(r.lastInsertRowid) as QuestEvent;
  }

  /** The newest event of every quest (one query), for board badges like "Lost in the dungeon". */
  lastEvents(): Map<number, QuestEvent> {
    const rows = this.db.prepare(
      "SELECT e.* FROM events e JOIN (SELECT quest_id, MAX(id) AS id FROM events GROUP BY quest_id) m ON e.id = m.id",
    ).all() as QuestEvent[];
    return new Map(rows.map((r) => [r.quest_id, r]));
  }

  listEvents(questId: number, afterId = 0, limit = 500): QuestEvent[] {
    return this.db.prepare("SELECT * FROM events WHERE quest_id = ? AND id > ? ORDER BY id LIMIT ?")
      .all(questId, afterId, limit) as QuestEvent[];
  }

  // ---------- approvals ----------

  /** Records a request and moves the quest to "awaiting_seal". The run should end after this. */
  requestApproval(questId: number, kind: ApprovalKind, details: string, allowedToolRule?: string, actor = "brain"): Approval {
    if (kind === "action") {
      if (!allowedToolRule) throw new RuleError("Action approvals need allowed_tool_rule (the exact tool rule to allow).");
      validateToolRule(allowedToolRule);
    }
    return this.db.transaction(() => {
      const q = this.getQuest(questId);
      const pending = this.db.prepare("SELECT id FROM approvals WHERE quest_id = ? AND status = 'pending'").get(questId);
      if (pending) throw new RuleError(`Quest ${questId} already has a pending approval. Wait for Vikash's decision.`);
      if (q.status !== "awaiting_seal") this.updateQuest(questId, { status: "awaiting_seal" }, actor);
      if (kind === "plan") this.updateQuest(questId, { plan: details }, actor);
      const r = this.db.prepare(
        `INSERT INTO approvals (quest_id, kind, details, allowed_tool_rule, created_at) VALUES (?, ?, ?, ?, ?)`,
      ).run(questId, kind, maskSecrets(details), allowedToolRule ?? null, now());
      this.addEvent(questId, {
        agent: actor, type: "approval",
        summary: kind === "plan" ? "Plan submitted for your seal" : `Asks permission: ${allowedToolRule}`,
      });
      return this.getApproval(Number(r.lastInsertRowid));
    })();
  }

  getApproval(id: number): Approval {
    const a = this.db.prepare("SELECT * FROM approvals WHERE id = ?").get(id) as Approval | undefined;
    if (!a) throw new NotFoundError(`Approval ${id}`);
    return a;
  }

  listApprovals(questId: number): Approval[] {
    return this.db.prepare("SELECT * FROM approvals WHERE quest_id = ? ORDER BY id").all(questId) as Approval[];
  }

  /**
   * Vikash seals (approves) or tears (denies) a pending request, and the quest moves on:
   * plan approved → ready (runner executes); plan rejected → war_room (runner re-plans with the reason);
   * action approved/denied → ready (runner resumes the session and tells the brain the decision).
   * An edited plan replaces the brain's plan before approval.
   */
  sealDecision(approvalId: number, approved: boolean, reason?: string, editedPlan?: string): Approval {
    return this.db.transaction(() => {
      const a = this.decideApproval(approvalId, approved, reason);
      if (a.kind === "plan" && approved && editedPlan?.trim()) this.updateQuest(a.quest_id, { plan: editedPlan }, "vikash");
      const target = a.kind === "plan" && !approved ? "war_room" : "ready";
      const q = this.getQuest(a.quest_id);
      if (q.status === "awaiting_seal") this.updateQuest(a.quest_id, { status: target }, "vikash");
      return a;
    })();
  }

  /** Vikash's decision (from the UI). Status moves are done by the runner/UI flow, not here. */
  decideApproval(id: number, approved: boolean, reason?: string, actor = "vikash"): Approval {
    return this.db.transaction(() => {
      const a = this.getApproval(id);
      if (a.status !== "pending") throw new RuleError(`Approval ${id} was already ${a.status}.`);
      this.db.prepare("UPDATE approvals SET status = ?, reason = ?, decided_at = ? WHERE id = ?")
        .run(approved ? "approved" : "denied", maskSecrets(reason ?? null), now(), id);
      this.addEvent(a.quest_id, {
        agent: actor, type: "approval",
        summary: `${approved ? "Sealed (approved)" : "Torn (denied)"}: ${a.kind}${reason ? `: ${reason}` : ""}`,
      });
      return this.getApproval(id);
    })();
  }
}
