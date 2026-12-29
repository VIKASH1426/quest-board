// Builds the exact command line for each brain run. Pure functions, so they're unit-tested.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT, dbPath } from "../config";
import type { Difficulty } from "../store/types";
import { type Effort, loadAgents, withEslintForReviewer, withPlaywrightForE2E } from "./agents";
import { ESLINT_TOOL, PLAYWRIGHT_TOOLS } from "./mcp-extras";
import { ASK_LOCAL_TOOL, ollamaModel, ollamaUrl } from "../mcp/local-llm";

export type RunMode = "plan" | "execute";

// QUEST_TIMEOUT_MS overrides both timeouts (used by the failure tests).
const t = (ms: number) => Number(process.env.QUEST_TIMEOUT_MS) || ms;
export const CAPS = {
  plan: { maxTurns: 30, get timeoutMs() { return t(10 * 60_000); } },
  execute: { maxTurns: 60, get timeoutMs() { return t(25 * 60_000); } },
} as const;

const MCP = (tool: string) => `mcp__task-board__${tool}`;

/** Tools every run may use: reading, and talking to the task board about its own quest. */
const READ_ONLY = ["Read", "Grep", "Glob", "ToolSearch"]; // ToolSearch loads the (deferred) MCP tools
// map_get / map_flag (step 21.6): the brain reads the project map and flags it when it's wrong; it can't change it.
const BOARD = ["get_quest", "list_quests", "update_quest", "add_log", "request_approval", "create_quest", "assign_quest", "complete_quest", "map_get", "map_flag"].map(MCP);
const READ_GIT = ["Bash(git status)", "Bash(git status:*)", "Bash(git diff)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(ls:*)"];

/** Running tests/typechecks: the usual commands in a Node project. No installs, no pushes. Also the PM's check runs (21.7). */
export const TEST_COMMANDS = [
  "Bash(npm test)", "Bash(npm test:*)", "Bash(npm run test)", "Bash(npm run test:*)",
  "Bash(npx vitest run)", "Bash(npx vitest run:*)", "Bash(npm run typecheck)", "Bash(npx tsc --noEmit)",
  // E2E (e2e-runner). `npx --no` refuses to download Playwright if the project doesn't already have it.
  "Bash(npx --no playwright test)", "Bash(npx --no playwright test:*)",
];
const TESTS = TEST_COMMANDS;

/**
 * Least privilege per phase.
 * Planning can look around and delegate read-only exploration, but can't edit.
 * Executing can edit and delegate. Approved action rules (from the seal flow) are added verbatim.
 */
export function allowedTools(mode: RunMode, approvedRules: string[] = []): string[] {
  const base = [...READ_ONLY, ...BOARD, ...READ_GIT];
  // Edit(./**) = only files under the current directory, which is the quest's worktree.
  const phase = mode === "plan" ? ["Agent", "Task"] : ["Agent", "Task", "Edit(./**)", "Write(./**)", ...TESTS];
  return [...new Set([...base, ...phase, ...approvedRules])];
}

/**
 * Junk reads (step 13.7): big, generated files that burn tokens and say nothing about the code.
 * Read denies also cover Grep and Glob (best effort, per the Claude Code docs). `**` = at any depth.
 * Checked with a real run: Read of node_modules/… and package-lock.json were both denied.
 */
export const JUNK_DIRS = ["node_modules", "dist", "build", ".next", "coverage"];
export const JUNK_FILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"];
const JUNK_READS = [...JUNK_DIRS.map((d) => `Read(**/${d}/**)`), ...JUNK_FILES.map((f) => `Read(**/${f})`)];

/** Tools we never want, even if something would allow them: outward-facing or off-topic. */
export const DISALLOWED = [
  "WebFetch", "WebSearch", "PowerShell", "CronCreate", "CronDelete", "RemoteTrigger", "PushNotification",
  "SendMessage", "Artifact", "ArtifactComments", "ArtifactData", "DesignSync", "ScheduleWakeup",
  "EnterWorktree", "ExitWorktree", "Bash(git push:*)", "Bash(npm install:*)", "Bash(npm i:*)", "Bash(rm -rf:*)",
  ...JUNK_READS,
];

/**
 * Deny rules beat allow rules in Claude Code. So when Vikash approves e.g. "Bash(npm install slugify)",
 * drop the blanket "Bash(npm install:*)" deny for that run, or the approval would have no effect.
 * Only the deny patterns that cover an approved command are dropped.
 */
export function disallowedTools(approvedRules: string[]): string[] {
  const covers = (deny: string, rule: string) => {
    const r = /^(\w+)\((.*)\)$/.exec(rule);
    if (!r) return false;
    // Junk-read denies: an approved Read of e.g. ./build/report.txt drops only the "build" deny.
    const junk = /^Read\(\*\*\/(.+?)(\/\*\*)?\)$/.exec(deny);
    if (junk) {
      if (r[1] !== "Read") return false;
      const p = "/" + r[2].replace(/\\/g, "/").replace(/^\.?\//, "");
      return junk[2] ? p.includes(`/${junk[1]}/`) : p.endsWith(`/${junk[1]}`);
    }
    const d = /^(\w+)\((.*):\*\)$/.exec(deny);
    return !!d && d[1] === r[1] && r[2].startsWith(d[2]);
  };
  return DISALLOWED.filter((deny) => !approvedRules.some((rule) => covers(deny, rule)));
}

/** Per-run folder (inside data/, git-ignored) for the MCP config and agents JSON. */
export function writeRunFiles(questId: number, extras: { eslint?: boolean; localLlm?: boolean; devUrl?: string } = {}): { mcpConfig: string; agentsFile: string } {
  const dir = path.join(process.env.QUEST_RUNS_DIR || path.join(ROOT, "data", "runs"), String(questId));
  mkdirSync(dir, { recursive: true });
  const mcpConfig = path.join(dir, "mcp.json");
  const agentsFile = path.join(dir, "agents.json");
  // Written with JSON.stringify: Windows backslashes are escaped correctly (shells mangle them).
  writeFileSync(mcpConfig, JSON.stringify({
    mcpServers: {
      "task-board": {
        type: "stdio",
        command: process.execPath, // node.exe directly: no shell, no .cmd shim
        // Absolute tsx loader URL: the server is started in the quest's worktree (Claude Code ignores
        // a `cwd` here), where a bare "--import tsx" can't be found.
        args: ["--import", import.meta.resolve("tsx"), path.join(ROOT, "src", "mcp", "server.ts")],
        env: { QUEST_ID: String(questId), QUEST_DB: dbPath() }, // scoped to this quest
      },
      // ask_local (18.1): the brain's cheap local helper, only when Ollama is running with the model.
      ...(extras.localLlm ? {
        "local-llm": {
          type: "stdio",
          command: process.execPath,
          args: ["--import", import.meta.resolve("tsx"), path.join(ROOT, "src", "mcp", "local-llm.ts")],
          env: { QUEST_OLLAMA_URL: ollamaUrl(), QUEST_OLLAMA_MODEL: ollamaModel() },
        },
      } : {}),
    },
  }, null, 2));
  let party = loadAgents();
  if (extras.eslint) party = withEslintForReviewer(party);
  if (extras.devUrl) party = withPlaywrightForE2E(party, extras.devUrl, path.join(dir, "playwright"));
  writeFileSync(agentsFile, JSON.stringify(party, null, 2));
  return { mcpConfig, agentsFile };
}

export interface ArgsInput {
  mode: RunMode;
  questId: number;
  mcpConfig: string;
  agentsFile: string;
  resumeSessionId?: string | null;
  approvedRules?: string[];
  model?: string;
  /** est. USD this run may spend (--max-budget-usd). A soft cap: checked between turns, so one turn can overshoot. */
  maxBudgetUsd?: number;
  /** --effort for the brain. Subagents get theirs from the --agents JSON. */
  effort?: Effort;
  /** The reviewer has the ESLint MCP server this run (15.2): allow its one tool. */
  eslint?: boolean;
  /** The brain has ask_local this run (18.1): allow it. */
  localLlm?: boolean;
  /** The e2e-runner has Playwright this run (15.3): allow its listed browser tools. */
  browser?: boolean;
}

/** The brain's effort (step 13.2): medium for planning and executing, high once a quest is known to be Gold. */
export function runEffort(difficulty: Difficulty | null): Effort {
  return difficulty === "gold" ? "high" : "medium";
}

/** The full argument list for claude.exe. The prompt goes in via stdin (a variadic flag would swallow it). */
export function buildArgs(i: ArgsInput): string[] {
  const args = [
    "-p",
    "--output-format", "stream-json", "--verbose",
    "--model", i.model ?? "sonnet",
    "--max-turns", String(CAPS[i.mode].maxTurns),
    // Ignore user-level settings (personal hooks/plugins) and pass the party explicitly.
    // Not --safe-mode: it also ignores --agents and --mcp-config. Not --bare: needs a paid API key.
    // Trade-off: the global CLAUDE.md still loads; prompts/brain.md tells the brain its rules win.
    "--setting-sources", "project,local",
    "--agents", i.agentsFile,
    "--strict-mcp-config", "--mcp-config", i.mcpConfig,
    "--append-system-prompt-file", path.join(ROOT, "prompts", "brain.md"),
  ];
  if (i.effort) args.push("--effort", i.effort);
  if (i.maxBudgetUsd != null) args.push("--max-budget-usd", i.maxBudgetUsd.toFixed(2));
  if (i.resumeSessionId) args.push("--resume", i.resumeSessionId);
  // Variadic flags last, each followed by another flag so nothing after them is swallowed.
  args.push("--disallowedTools", ...disallowedTools(i.approvedRules ?? []));
  args.push("--allowedTools", ...allowedTools(i.mode, i.approvedRules), ...(i.eslint ? [ESLINT_TOOL] : []), ...(i.localLlm ? [ASK_LOCAL_TOOL] : []), ...(i.browser ? PLAYWRIGHT_TOOLS : []));
  return args;
}
