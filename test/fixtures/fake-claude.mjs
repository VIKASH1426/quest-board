// A stand-in for claude.exe, used by the runner failure tests (no real Claude usage).
// FAKE_CLAUDE_MODE: crash | hang | usage | budget | listen | slow | legion
// FAKE_CLAUDE_ARGS_FILE: if set, the arguments it was started with are written there (JSON).
import { writeFileSync } from "node:fs";
if (process.env.FAKE_CLAUDE_ARGS_FILE) writeFileSync(process.env.FAKE_CLAUDE_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
process.stdin.resume();
let stdin = "";
process.stdin.on("data", (d) => {
  stdin += d;
  // FAKE_CLAUDE_STDIN_FILE: if set, the prompt it received is written there (step 14.3 test).
  if (process.env.FAKE_CLAUDE_STDIN_FILE) writeFileSync(process.env.FAKE_CLAUDE_STDIN_FILE, stdin);
});

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const mode = process.env.FAKE_CLAUDE_MODE ?? "crash";
out({ type: "system", subtype: "init", session_id: "fake-session-1" });

if (mode === "crash") {
  process.stderr.write("fake crash: the process fell over\n");
  process.exit(1);
}
if (mode === "hang") {
  setInterval(() => {}, 1_000_000); // never prints again, never exits
}
if (mode === "usage") {
  out({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });
  out({ type: "result", subtype: "success", is_error: true, num_turns: 1, result: "Claude AI usage limit reached|1700000000" });
  process.exit(1);
}
if (mode === "budget") {
  // Shaped like a real run that hit --max-budget-usd (recorded 2026-11-23, see test/fixtures/budget-result.json).
  out({ type: "result", subtype: "error_max_budget_usd", is_error: true, num_turns: 3, total_cost_usd: 0.8,
    modelUsage: { "claude-sonnet-5-5": { costUSD: 0.8, inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 9000, cacheCreationInputTokens: 1000 } }, terminal_reason: "budget_exhausted", errors: ["Reached maximum budget ($0.75)"] });
  process.exit(1);
}
if (mode === "listen") {
  // Waits for the whole prompt on stdin (saved via FAKE_CLAUDE_STDIN_FILE), then ends normally.
  process.stdin.on("end", () => {
    out({ type: "result", subtype: "success", is_error: false, num_turns: 1, result: "listened" });
    process.exit(0);
  });
}
if (mode === "legion") {
  // A scripted stream shaped like a real run with subagents (Legion room end-to-end check, step 20):
  // quick-fixer reads and edits README.md, then test-runner runs the tests. One line per FAKE_CLAUDE_DELAY_MS.
  const brain = (content) => ({ type: "assistant", message: { content } });
  const sub = (parent, content) => ({ type: "assistant", parent_tool_use_id: parent, message: { content } });
  const lines = [
    brain([{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "quick-fixer", description: "Fix the typo in README.md" } }]),
    { type: "system", subtype: "task_started", task_id: "k1", subagent_type: "quick-fixer", tool_use_id: "t1" },
    sub("t1", [{ type: "tool_use", id: "u1", name: "Read", input: { file_path: "C:\\demo\\README.md" } }]),
    sub("t1", [{ type: "tool_use", id: "u2", name: "Edit", input: { file_path: "C:\\demo\\README.md" } }]),
    { type: "system", subtype: "task_notification", task_id: "k1", status: "completed", summary: "Fixed 'teh' -> 'the' in README.md" },
    brain([{ type: "tool_use", id: "t2", name: "Agent", input: { subagent_type: "test-runner", description: "Run the tests" } }]),
    { type: "system", subtype: "task_started", task_id: "k2", subagent_type: "test-runner", tool_use_id: "t2" },
    sub("t2", [{ type: "tool_use", id: "u3", name: "Bash", input: { command: "npm test" } }]),
    { type: "system", subtype: "task_notification", task_id: "k2", status: "completed", summary: "RESULT: PASS (3 passed)" },
    { type: "result", subtype: "success", is_error: false, num_turns: 6, result: "done" },
  ];
  const delay = Number(process.env.FAKE_CLAUDE_DELAY_MS) || 1200;
  lines.forEach((l, i) => setTimeout(() => { out(l); if (i === lines.length - 1) process.exit(0); }, (i + 1) * delay));
}
if (mode === "slow") {
  // Takes FAKE_CLAUDE_DELAY_MS (default 1500) and then ends without finishing the quest (concurrency tests, 18.3).
  setTimeout(() => {
    out({ type: "result", subtype: "success", is_error: false, num_turns: 1, result: "slow run done" });
    process.exit(0);
  }, Number(process.env.FAKE_CLAUDE_DELAY_MS) || 1500);
}
if (mode === "pmcheck") {
  // A PM check run (step 21.7). It starts the REAL task-board MCP server from the run's own --mcp-config (so the
  // config is tested too), reads the map, and records FAKE_CHECK_VERDICT (works | broken | none) for every flow.
  process.stdin.on("end", async () => {
    const { readFileSync } = await import("node:fs");
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    const argv = process.argv;
    const cfg = JSON.parse(readFileSync(argv[argv.indexOf("--mcp-config") + 1], "utf8")).mcpServers["task-board"];
    const client = new Client({ name: "fake-pm", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: cfg.command, args: cfg.args, env: { ...process.env, ...cfg.env }, stderr: "ignore" }));
    const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
    const map = await call("map_get", {});
    const verdict = process.env.FAKE_CHECK_VERDICT ?? "works";
    for (const f of map.items.filter((i) => i.kind === "flow" && i.status !== "draft")) {
      if (verdict === "none") continue;
      await call("map_check_result", { flow_id: f.id, result: verdict, note: verdict === "works" ? "all acceptance checks passed" : "3 people got $36.66 each; expected $36.67, $36.67, $36.66" });
      if (verdict === "broken") await call("map_propose_fix", { flow_id: f.id, title: "Give the leftover cent to the first person", why: "The flow's check failed: shares didn't add up to the total." });
    }
    await client.close();
    out({ type: "result", subtype: "success", is_error: false, num_turns: 4, result: "Checked.", session_id: "fake-check",
      model_usage_since_last_result: { "claude-sonnet-5-5": { costUSD: 0.12, inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 900, cacheCreationInputTokens: 100 } } });
    process.exit(0);
  });
}
if (mode === "pm") {
  // A PM chat turn (step 21.4), shaped like the spike's recording: streamed text pieces, a map tool call, a result
  // with this turn's own cost. With FAKE_CLAUDE_RESUME_FAILS=1, a --resume run fails like a lost session.
  process.stdin.on("end", () => {
    if (process.env.FAKE_CLAUDE_RESUME_FAILS && process.argv.includes("--resume")) {
      process.stderr.write("No conversation found with session ID: gone\n");
      process.exit(1);
    }
    const delta = (text) => out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
    delta("Who is it ");
    delta("for?");
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__task-board__map_add_flow", input: { title: "Split a bill" } }] } });
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "C:\\x\\docs\\usecase.md" } }] } });
    out({ type: "assistant", message: { content: [{ type: "text", text: "Who is it for?" }] } });
    out({ type: "result", subtype: "success", is_error: false, num_turns: 2, result: "Who is it for?", session_id: "fake-session-1",
      model_usage_since_last_result: { "claude-sonnet-5-5": { costUSD: 0.04, inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 900, cacheCreationInputTokens: 100 } } });
    process.exit(0);
  });
}
