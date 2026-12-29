// Builds the --agents JSON from this repo's agents/*.md (the master copies of the party).
// Why: runs use --setting-sources project,local to keep Vikash's personal hooks/plugins out of the brain,
// but that also hides user-level agents. Passing them explicitly keeps the party, pinned to this repo's version.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { ESLINT_TOOL, eslintServer, PLAYWRIGHT_TOOLS, playwrightServer } from "./mcp-extras";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface AgentDef {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
  effort?: Effort;
  /** Inline MCP servers for this subagent only (step 15): [{ name: serverConfig }]. */
  mcpServers?: Record<string, unknown>[];
}

/** Give the e2e-runner a headless browser for this run (15.3), limited to the dev server's address. */
export function withPlaywrightForE2E(party: Record<string, AgentDef>, devUrl: string, outputDir: string): Record<string, AgentDef> {
  const r = party["e2e-runner"];
  if (!r) return party;
  const hint = `\n\nThis quest's app is running at ${devUrl} (started by the runner). You have Playwright browser tools ` +
    "(mcp__playwright__*) that can open only that address. Check the flows the quest touches: navigate, take a snapshot, " +
    "click and type like a user, read console errors. Report what works and what doesn't, with the page and step.";
  return { ...party, "e2e-runner": { ...r, prompt: r.prompt + hint, tools: [...(r.tools ?? []), ...PLAYWRIGHT_TOOLS], mcpServers: [{ playwright: playwrightServer(devUrl, outputDir) }] } };
}

/** Give the reviewer the ESLint MCP server for this run (15.2): its tool, and the server itself, scoped to it. */
export function withEslintForReviewer(party: Record<string, AgentDef>): Record<string, AgentDef> {
  const r = party.reviewer;
  if (!r) return party;
  // The hint is added here (not in agents/reviewer.md) so the ~/.claude copy stays identical to the master file.
  const hint = "\n\nThis project uses ESLint, and you have the lint-files tool. Run it once on the changed files " +
    "(absolute paths) and report real lint errors in your review. Don't report style the project's config allows.";
  return { ...party, reviewer: { ...r, prompt: r.prompt + hint, tools: [...(r.tools ?? []), ESLINT_TOOL], mcpServers: [{ eslint: eslintServer() }] } };
}

/**
 * Cost policy (step 13.2): agents doing simple, well-defined work think less. Others inherit the run's effort.
 * Set here, not in the agent files, so the copies in ~/.claude/agents stay identical to agents/.
 * An `effort:` line in an agent file wins over this.
 */
export const SUBAGENT_EFFORT: Partial<Record<string, Effort>> = {
  "quick-fixer": "low", // one-file, obvious changes
  "test-runner": "low", // runs commands and reports failures
  scribe: "low", // writes down a plan Vikash already sealed
};

/** Minimal frontmatter parser for our own simple files: `key: value` lines between --- fences. */
export function parseAgentFile(text: string): { name: string; def: AgentDef } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error("Agent file has no frontmatter.");
  const fields: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  if (!fields.name || !fields.description) throw new Error("Agent file needs name and description.");
  return {
    name: fields.name,
    def: {
      description: fields.description,
      prompt: m[2].trim(),
      tools: fields.tools ? fields.tools.split(",").map((t) => t.trim()).filter(Boolean) : undefined,
      model: fields.model || undefined,
      effort: (EFFORTS as readonly string[]).includes(fields.effort) ? (fields.effort as Effort) : undefined,
    },
  };
}

export function loadAgents(dir = path.join(ROOT, "agents")): Record<string, AgentDef> {
  const out: Record<string, AgentDef> = {};
  for (const f of readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".md"))) {
    const { name, def } = parseAgentFile(readFileSync(/*turbopackIgnore: true*/ path.join(dir, f), "utf8"));
    const effort = def.effort ?? SUBAGENT_EFFORT[name];
    out[name] = effort ? { ...def, effort } : def;
  }
  return out;
}
