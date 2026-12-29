// The product manager's command lines (step 21). Pure functions plus one file writer, so they're unit-tested.
// Two kinds of PM run:
// - chat:  one reply in the PM chat, resuming the project's session. Reads the project, drafts the map. Nothing else.
// - check: after a flow's quests are merged, walk its acceptance checks on a temporary checkout of main
//          (tests and commands from the safe list, or a headless browser on the dev server).
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, dbPath } from "../config";
import { DISALLOWED, TEST_COMMANDS } from "../runner/claude-args";
import { PLAYWRIGHT_TOOLS, playwrightServer } from "../runner/mcp-extras";

export type PmRunKind = "chat" | "check";

const MCP = (t: string) => `mcp__task-board__${t}`;
const READ = ["Read", "Grep", "Glob", "ToolSearch"]; // ToolSearch loads the (deferred) MCP tools
/** Drafting the map. Not map_check_result / map_propose_fix: a verdict needs a real check run. */
export const PM_CHAT_TOOLS = [...READ, ...["map_get", "map_add_flow", "map_add_quest", "map_add_decision", "map_update_item", "map_link", "map_unlink", "map_remove_item"].map(MCP)];
/** Checking: read, run the project's tests (same safe list as quest runs), record verdicts, propose fixes. */
export const PM_CHECK_TOOLS = [...READ, ...["map_get", "map_check_result", "map_propose_fix"].map(MCP), ...TEST_COMMANDS];
/**
 * Never, in any PM run: the PM doesn't change code or start agents. Bash is denied outright in chat.
 * .env files too: --setting-sources project,local drops Vikash's user-level deny rules, so the prompt's "never read .env" gets a lock.
 */
export const PM_DENY = ["Edit", "Write", "NotebookEdit", "Agent", "Task", "Read(**/.env)", "Read(**/.env.*)"];

export const PM_CAPS = {
  chat: { maxTurns: 25, get timeoutMs() { return Number(process.env.QUEST_PM_TIMEOUT_MS) || 5 * 60_000; } },
  check: { maxTurns: 40, get timeoutMs() { return Number(process.env.QUEST_PM_TIMEOUT_MS) || 15 * 60_000; } },
} as const;

const fromEnv = (name: string, def: number) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : def; };
/** est. USD per chat reply and per check run (`--max-budget-usd`). Both count toward the daily budget. */
export const pmTurnBudget = () => fromEnv("QUEST_BUDGET_PM_TURN", 0.3);
export const pmCheckBudget = () => fromEnv("QUEST_BUDGET_PM_CHECK", 0.75);
/** Sonnet by default: chat stays affordable on the plan. */
export const pmModel = () => process.env.QUEST_PM_MODEL || "sonnet";

/** A short, stable folder name per project (paths have characters folder names can't). */
export const projectKey = (project: string) => createHash("sha256").update(path.resolve(project).toLowerCase()).digest("hex").slice(0, 12);

/** Per-project run folder (inside data/, git-ignored) with the MCP config: task-board scoped to this project's map. */
export function writePmRunFiles(project: string, kind: PmRunKind, devUrl?: string): { mcpConfig: string; dir: string } {
  const dir = path.join(/*turbopackIgnore: true*/ process.env.QUEST_RUNS_DIR || path.join(ROOT, "data", "runs"), `pm-${projectKey(project)}`);
  mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  const mcpConfig = path.join(dir, `mcp-${kind}.json`);
  writeFileSync(/*turbopackIgnore: true*/ mcpConfig, JSON.stringify({
    mcpServers: {
      "task-board": {
        type: "stdio",
        command: process.execPath,
        // The tsx loader as an absolute file URL. Not import.meta.resolve("tsx") as in claude-args.ts: this code also
        // runs inside the bundled Next server, where import.meta.resolve doesn't exist ("resolve is not a function").
        args: ["--import", pathToFileURL(path.join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href, path.join(ROOT, "src", "mcp", "server.ts")],
        env: { QUEST_PM_PROJECT: project, QUEST_DB: dbPath() }, // only this project's map tools
      },
      // A web app's check gets a headless browser that can open only the dev server (same setup as 15.3).
      ...(devUrl ? { playwright: playwrightServer(devUrl, path.join(dir, "playwright")) } : {}),
    },
  }, null, 2));
  return { mcpConfig, dir };
}

export interface PmArgsInput {
  kind: PmRunKind;
  mcpConfig: string;
  resumeSessionId?: string | null;
  maxBudgetUsd: number;
  model?: string;
  /** Check runs on a web app: allow the Playwright tools (the server is in the MCP config). */
  browser?: boolean;
}

export function pmArgs(i: PmArgsInput): string[] {
  const args = [
    "-p", "--output-format", "stream-json", "--verbose",
    "--model", i.model ?? pmModel(),
    "--max-turns", String(PM_CAPS[i.kind].maxTurns),
    // Same isolation as the brain: no personal hooks or plugins (see docs/architecture.md → Decisions).
    "--setting-sources", "project,local",
    "--strict-mcp-config", "--mcp-config", i.mcpConfig,
    "--append-system-prompt-file", path.join(ROOT, "prompts", "pm.md"),
    "--effort", "medium",
    "--max-budget-usd", i.maxBudgetUsd.toFixed(2),
  ];
  // Chat replies stream to the page as they're written (spike 21.1).
  if (i.kind === "chat") args.push("--include-partial-messages");
  if (i.resumeSessionId) args.push("--resume", i.resumeSessionId);
  // Variadic flags last, each followed by another flag so nothing after them is swallowed.
  args.push("--disallowedTools", ...DISALLOWED, ...PM_DENY, ...(i.kind === "chat" ? ["Bash"] : []));
  args.push("--allowedTools", ...(i.kind === "chat" ? PM_CHAT_TOOLS : PM_CHECK_TOOLS), ...(i.browser ? PLAYWRIGHT_TOOLS : []));
  return args;
}
