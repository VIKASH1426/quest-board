// Shared vocabulary. The `as const` arrays are the single source of truth for both the
// TypeScript types and the zod validators in the MCP server.

export const STATUSES = [
  "notice_board", // inbox
  "war_room", // planning
  "awaiting_seal", // needs approval
  "ready", // ready to depart
  "on_quest", // running
  "trial", // tests + review (or trial complete, when `report` is set)
  "completed", // merged by Vikash
  "fallen", // failed / rejected
] as const;
export type Status = (typeof STATUSES)[number];

export const DIFFICULTIES = ["bronze", "silver", "gold"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** The party. Must match the `name:` of each file in agents/ (plus "brain"). The original 4, then the ECC recruits. */
export const AGENTS = [
  "brain", "quick-fixer", "implementer", "test-runner", "reviewer",
  "code-explorer", "planner", "code-simplifier", "refactor-cleaner", "performance-optimizer", "e2e-runner",
  "security-reviewer", "pr-test-analyzer", "scribe",
] as const;
export type AgentName = (typeof AGENTS)[number];

export const EVENT_TYPES = ["plan", "delegate", "tool_call", "result", "error", "approval", "status_change"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const APPROVAL_KINDS = ["plan", "action"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "denied"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface Quest {
  id: number;
  title: string;
  description: string;
  repo_path: string;
  priority: number;
  status: Status;
  difficulty: Difficulty | null;
  plan: string | null;
  assigned_agent: AgentName | null;
  parent_id: number | null;
  session_id: string | null;
  worktree_path: string | null;
  branch: string | null;
  attempts: number;
  review_loops: number;
  report: string | null;
  /** Added by Vikash with "Raise budget" (schema v3). The quest budget = base for its difficulty + this. */
  budget_extra_usd: number;
  /** 1 = the runner starts the dev server and the e2e-runner gets Playwright (schema v6). */
  needs_browser: number;
  created_at: string;
  updated_at: string;
}

export interface QuestEvent {
  id: number;
  quest_id: number;
  ts: string;
  agent: string;
  type: EventType;
  summary: string;
  cost_usd_est: number | null;
  duration_ms: number | null;
  /** Tokens (schema v4), only on lines that carry est. cost. cache_write = cache creation. */
  tokens_in: number | null;
  tokens_out: number | null;
  tokens_cache_read: number | null;
  tokens_cache_write: number | null;
}

/** Token counts for one run (or one model in a run). */
export interface Tokens { in: number; out: number; cacheRead: number; cacheWrite: number }

export const PROJECT_STATUSES = ["awaiting_seal", "sealed"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** A project founded from the Quest Board. Agents may work in it only once it's sealed. */
export interface Project {
  id: number;
  name: string;
  path: string;
  what: string;
  who: string;
  done: string;
  commit_sha: string;
  status: ProjectStatus;
  first_quest_id: number | null;
  created_at: string;
  sealed_at: string | null;
  /** 1 = "Discuss it with the PM first" (schema v7): sealing opens the PM chat instead of posting the docs quest. */
  discuss_first: number;
}

export interface Approval {
  id: number;
  quest_id: number;
  kind: ApprovalKind;
  details: string;
  allowed_tool_rule: string | null;
  status: ApprovalStatus;
  reason: string | null;
  created_at: string;
  decided_at: string | null;
}
