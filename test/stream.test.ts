import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { StreamParser } from "../src/runner/stream";

// Synthetic lines shaped like real `claude -p --output-format stream-json --verbose` output.
const lines = [
  { type: "system", subtype: "init", session_id: "sess-1" },
  { type: "assistant", parent_tool_use_id: null, message: { content: [
    { type: "tool_use", id: "t1", name: "Read", input: { file_path: "src/math.ts" } },
    { type: "tool_use", id: "t2", name: "mcp__task-board__assign_quest", input: {} },
    { type: "tool_use", id: "t3", name: "Agent", input: { subagent_type: "implementer", description: "Add median" } },
  ] } },
  { type: "system", subtype: "task_started", task_id: "task-a", tool_use_id: "t3", subagent_type: "implementer" },
  { type: "assistant", parent_tool_use_id: "t3", message: { content: [{ type: "tool_use", id: "t4", name: "Edit", input: { file_path: "src/math.ts" } }] } },
  { type: "system", subtype: "permission_denied", tool_name: "Bash", agent_id: "task-a" },
  { type: "result", subtype: "success", num_turns: 3, duration_ms: 1000, total_cost_usd: 0.1, session_id: "sess-1", result: "delegated" },
  { type: "system", subtype: "task_notification", task_id: "task-a", status: "completed", summary: "Added median and tests" },
  { type: "assistant", parent_tool_use_id: null, message: { content: [
    { type: "tool_use", id: "t5", name: "Agent", input: { subagent_type: "reviewer", description: "Review" } },
  ] } },
  { type: "result", subtype: "success", num_turns: 2, duration_ms: 500, total_cost_usd: 0.22, session_id: "sess-1", result: "QUEST REPORT ok" },
].map((l) => JSON.stringify(l));

function parseAll() {
  const p = new StreamParser();
  const events = ["not json", ...lines].flatMap((l) => p.feed(l));
  return { p, events };
}

describe("StreamParser", () => {
  it("attributes work to the right agent", () => {
    const { events } = parseAll();
    expect(events.map((e) => `${e.agent}|${e.type}|${e.summary}`)).toEqual([
      "brain|tool_call|Read src/math.ts",
      "brain|delegate|→ implementer: Add median",
      "implementer|tool_call|Edit src/math.ts",
      "implementer|error|Denied: Bash (not on this run's allowed list)",
      "implementer|result|completed: Added median and tests",
      "brain|delegate|→ reviewer: Review",
    ]);
  });

  it("skips task-board tools (they log themselves)", () => {
    expect(parseAll().events.some((e) => e.summary.includes("assign_quest"))).toBe(false);
  });

  it("sums turns and duration across results but keeps the running cost total", () => {
    const { p } = parseAll();
    expect(p.summary).toMatchObject({
      sessionId: "sess-1", subtype: "success", numTurns: 5, durationMs: 1500, costUsdEst: 0.22,
      denials: 1, reviewerCalls: 1, lastDelegate: "reviewer", finalText: "QUEST REPORT ok", usageLimitHit: false,
    });
  });

  it("flags max turns and usage limits", () => {
    const p = new StreamParser();
    p.feed(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } }));
    p.feed(JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 30 }));
    expect(p.summary).toMatchObject({ subtype: "error_max_turns", isError: true, usageLimitHit: true });
  });
});

describe("tokens (step 13.3, recorded fixture: a real run with a Haiku subagent, two results)", () => {
  const recorded = () => {
    const p = new StreamParser();
    for (const l of readFileSync("test/fixtures/two-results.jsonl", "utf8").trim().split("\n")) p.feed(l);
    return p.summary;
  };

  it("takes the last modelUsage (a running total that includes subagents), per model", () => {
    const s = recorded();
    expect(s.models["claude-haiku-5-5"]).toEqual({
      costUsd: 0.003059, tokens: { in: 1204, out: 159, cacheRead: 103385, cacheWrite: 9931 },
    });
    expect(s.tokens).toEqual({ in: 1204, out: 159, cacheRead: 103385, cacheWrite: 9931 });
    expect(s.costUsdEst).toBe(0.003059);
  });

  it("without modelUsage, sums each result's own usage", () => {
    const p = new StreamParser();
    for (const l of readFileSync("test/fixtures/two-results.jsonl", "utf8").trim().split("\n")) {
      const m = JSON.parse(l);
      delete m.modelUsage;
      p.feed(JSON.stringify(m));
    }
    expect(p.summary.models).toEqual({});
    expect(p.summary.tokens).toEqual({ in: 6, out: 138, cacheRead: 103385, cacheWrite: 7785 });
  });
});

describe("plan usage (step 13.5)", () => {
  it("reads the 5-hour and weekly utilization from rate_limit_event (shape recorded 2026-11-23)", () => {
    const p = new StreamParser();
    p.feed(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", unifiedWindows: {
      five_hour: { utilization: 0.07, status: "allowed" }, seven_day: { utilization: 0.31, status: "allowed" } } } }));
    expect(p.summary.planUsage).toEqual({ fiveHour: 0.07, sevenDay: 0.31 });
    expect(p.summary.usageLimitHit).toBe(false);
  });
});

describe("resumed runs (recorded fixture, 2026-11-23)", () => {
  it("count only this run, not the session's running total", () => {
    const p = new StreamParser();
    p.feed(readFileSync("test/fixtures/resumed-result.json", "utf8").replace(/\s*\n\s*/g, " "));
    const raw = JSON.parse(readFileSync("test/fixtures/resumed-result.json", "utf8"));
    expect(raw.total_cost_usd).toBeGreaterThan(0.003); // session total, includes the first run
    expect(p.summary.costUsdEst).toBeCloseTo(raw.model_usage_since_last_result["claude-haiku-5-5"].costUSD, 6);
    expect(p.summary.costUsdEst!).toBeLessThan(0.001);
    expect(p.summary.tokens).toEqual({ in: 2, out: 4, cacheRead: 37232, cacheWrite: 324 });
  });

  it("several results in one run add up their shares", () => {
    const p = new StreamParser();
    const share = (c: number, r: number) => ({ "claude-haiku-5-5": { costUSD: c, inputTokens: 1, outputTokens: 1, cacheReadInputTokens: r, cacheCreationInputTokens: 0 } });
    p.feed(JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 9, modelUsage: share(9, 999), model_usage_since_last_result: share(0.1, 10) }));
    p.feed(JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 9.2, modelUsage: share(9.2, 999), model_usage_since_last_result: share(0.2, 20) }));
    expect(p.summary.costUsdEst).toBeCloseTo(0.3);
    expect(p.summary.tokens).toEqual({ in: 2, out: 2, cacheRead: 30, cacheWrite: 0 });
  });
});
