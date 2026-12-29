// Turns `claude -p --output-format stream-json --verbose` lines into quest-log events.
//
// What we learned from real streams (see docs/plan.md Learnings):
// - Subagents run as background tasks. system/task_started says which subagent a task is,
//   and system/task_notification carries its final summary.
// - Messages from a subagent carry parent_tool_use_id (and usually subagent_type).
// - Each subagent finishing triggers another brain turn with its own `result` message, so a stream
//   has several results. turns/duration are summed; total_cost_usd is already a running total.
import type { NewEvent } from "../store/store";
import type { Tokens } from "../store/types";

/** One model's share of a run: est. cost and tokens (from modelUsage). */
export interface ModelUsage { costUsd: number | null; tokens: Tokens }

const zero = (): Tokens => ({ in: 0, out: 0, cacheRead: 0, cacheWrite: 0 });
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A modelUsage-shaped object ({ model: { costUSD, inputTokens, … } }) → [model, ModelUsage] pairs. */
const toModels = (mu: Record<string, Record<string, unknown>>): [string, ModelUsage][] =>
  Object.entries(mu).map(([model, u]) => [model, {
    costUsd: typeof u?.costUSD === "number" ? u.costUSD : null,
    tokens: { in: n(u?.inputTokens), out: n(u?.outputTokens), cacheRead: n(u?.cacheReadInputTokens), cacheWrite: n(u?.cacheCreationInputTokens) },
  }]);

export interface RunSummary {
  sessionId: string | null;
  subtype: string | null; // "success" | "error_max_turns" | "error_during_execution" | ...
  isError: boolean;
  numTurns: number;
  durationMs: number;
  costUsdEst: number | null;
  denials: number;
  reviewerCalls: number;
  lastDelegate: string | null;
  finalText: string | null;
  usageLimitHit: boolean;
  /**
   * Per model for the whole run, subagents included (the last result's modelUsage: it's a running total).
   * e.g. { "claude-haiku-5-5": { costUsd: 0.001, tokens: {...} } }
   */
  models: Record<string, ModelUsage>;
  /** Tokens for the whole run: the sum over models, or (if a stream has no modelUsage) the sum of each result's usage. */
  tokens: Tokens;
  /** Real plan usage (0..1) from the last rate_limit_event, when the CLI reports it. */
  planUsage: { fiveHour: number | null; sevenDay: number | null } | null;
}

const SELF_LOGGING = /^mcp__task-board__/; // board tools write their own events
const QUIET_TOOLS = new Set(["ToolSearch", "TodoWrite"]);
const clip = (s: string, n = 300) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** A short, human summary of a tool call's input. */
export function describeTool(name: string, input: Record<string, unknown> | undefined): string {
  const i = input ?? {};
  const arg = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.url ?? "";
  return clip(`${name}${arg ? ` ${String(arg)}` : ""}`, 200);
}

export class StreamParser {
  readonly summary: RunSummary = {
    sessionId: null, subtype: null, isError: false, numTurns: 0, durationMs: 0, costUsdEst: null,
    denials: 0, reviewerCalls: 0, lastDelegate: null, finalText: null, usageLimitHit: false, models: {}, tokens: zero(), planUsage: null,
  };
  private usageSum = zero();
  private sawSince = false; // this stream has model_usage_since_last_result, so ignore the session totals // fallback: each result's top-level usage covers only that result's brain turns
  private byToolUse = new Map<string, string>(); // Agent tool_use id -> subagent name
  private byTask = new Map<string, string>(); // background task/agent id -> subagent name

  /** Feed one line; returns the events it produced (possibly none). Non-JSON lines are ignored. */
  feed(line: string): NewEvent[] {
    let m: Record<string, any>;
    try { m = JSON.parse(line); } catch { return []; }
    const out: NewEvent[] = [];

    if (m.type === "system") {
      if (m.subtype === "init" && m.session_id) this.summary.sessionId ??= m.session_id;
      if (m.subtype === "task_started" && m.task_id && m.subagent_type) {
        this.byTask.set(m.task_id, m.subagent_type);
        if (m.tool_use_id) this.byToolUse.set(m.tool_use_id, m.subagent_type);
      }
      if (m.subtype === "task_notification") {
        const who = this.byTask.get(m.task_id) ?? "subagent";
        out.push({ agent: who, type: "result", summary: clip(`${m.status ?? "done"}: ${m.summary ?? ""}`, 600) });
      }
      if (m.subtype === "permission_denied") {
        this.summary.denials++;
        const who = (m.agent_id && this.byTask.get(m.agent_id)) || "brain";
        out.push({ agent: who, type: "error", summary: `Denied: ${m.tool_name ?? "tool"} (not on this run's allowed list)` });
      }
      return out;
    }

    if (m.type === "rate_limit_event") {
      // Rejected = the plan's usage limit is hit; the runner pauses the queue (step 7).
      const status = m.rate_limit_info?.status ?? m.status;
      if (status === "rejected") this.summary.usageLimitHit = true;
      const w = m.rate_limit_info?.unifiedWindows;
      const util = (x: unknown) => (typeof x === "number" ? x : null);
      if (w) this.summary.planUsage = { fiveHour: util(w.five_hour?.utilization), sevenDay: util(w.seven_day?.utilization) };
      return out;
    }

    if (m.type === "assistant") {
      const who: string = m.parent_tool_use_id
        ? (m.subagent_type ?? this.byToolUse.get(m.parent_tool_use_id) ?? "subagent")
        : "brain";
      for (const c of m.message?.content ?? []) {
        if (c.type === "text" && who === "brain" && c.text?.trim()) this.summary.finalText = c.text;
        if (c.type !== "tool_use") continue;
        if (c.name === "Agent" || c.name === "Task") {
          const sub: string = c.input?.subagent_type ?? "general-purpose";
          this.byToolUse.set(c.id, sub);
          this.summary.lastDelegate = sub;
          if (sub === "reviewer") this.summary.reviewerCalls++;
          out.push({ agent: who, type: "delegate", summary: clip(`→ ${sub}: ${c.input?.description ?? ""}`) });
        } else if (!SELF_LOGGING.test(c.name) && !QUIET_TOOLS.has(c.name)) {
          out.push({ agent: who, type: "tool_call", summary: describeTool(c.name, c.input) });
        }
      }
      return out;
    }

    if (m.type === "result") {
      const s = this.summary;
      s.sessionId ??= m.session_id ?? null;
      s.subtype = m.subtype ?? s.subtype;
      s.isError = Boolean(m.is_error);
      s.numTurns += Number(m.num_turns ?? 0);
      s.durationMs += Number(m.duration_ms ?? 0);
      const since = m.model_usage_since_last_result;
      if (since && typeof since === "object") {
        // Best source: this result's own share. total_cost_usd and modelUsage are running totals for the whole
        // SESSION, so on a resumed run they include every earlier run (measured 2026-11-23). Add up the shares.
        this.sawSince = true;
        for (const [model, u] of toModels(since)) {
          const prev = s.models[model];
          s.models[model] = prev ? {
            costUsd: u.costUsd == null ? prev.costUsd : (prev.costUsd ?? 0) + u.costUsd,
            tokens: { in: prev.tokens.in + u.tokens.in, out: prev.tokens.out + u.tokens.out, cacheRead: prev.tokens.cacheRead + u.tokens.cacheRead, cacheWrite: prev.tokens.cacheWrite + u.tokens.cacheWrite },
          } : u;
        }
        s.costUsdEst = Object.values(s.models).reduce((a, x) => a + (x.costUsd ?? 0), 0);
      } else if (!this.sawSince) {
        // Older CLI output without the per-result share: the running totals, latest wins (over-counts on resume).
        if (typeof m.total_cost_usd === "number") s.costUsdEst = m.total_cost_usd;
        if (m.modelUsage && typeof m.modelUsage === "object") s.models = Object.fromEntries(toModels(m.modelUsage));
      }
      const u = m.usage ?? {};
      this.usageSum = {
        in: this.usageSum.in + n(u.input_tokens), out: this.usageSum.out + n(u.output_tokens),
        cacheRead: this.usageSum.cacheRead + n(u.cache_read_input_tokens), cacheWrite: this.usageSum.cacheWrite + n(u.cache_creation_input_tokens),
      };
      const models = Object.values(s.models);
      s.tokens = models.length
        ? models.reduce((a, x) => ({ in: a.in + x.tokens.in, out: a.out + x.tokens.out, cacheRead: a.cacheRead + x.tokens.cacheRead, cacheWrite: a.cacheWrite + x.tokens.cacheWrite }), zero())
        : { ...this.usageSum };
      if (typeof m.result === "string" && m.result.trim()) s.finalText = m.result;
      if (/usage limit|rate limit/i.test(String(m.result ?? ""))) s.usageLimitHit = true;
    }
    return out;
  }
}
