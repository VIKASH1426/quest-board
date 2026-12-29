// Extra MCP servers for one run (step 15), given only to the agents that need them.
// Rules: never registered globally, versions pinned in package.json, started with node.exe from THIS repo's
// node_modules (no npx, so nothing is downloaded during a run), and scoped to one subagent with an inline
// `mcpServers` entry in the --agents JSON: the server starts when that subagent starts and stops when it ends.
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";

/** ESLint 10 (bundled with @eslint/mcp) reads only flat config files, so only these turn the server on. */
export const ESLINT_FLAT_CONFIGS = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", "eslint.config.mts", "eslint.config.cts"];

export function projectUsesEslint(worktree: string): boolean {
  return ESLINT_FLAT_CONFIGS.some((f) => existsSync(/*turbopackIgnore: true*/ path.join(worktree, f)));
}

/**
 * Playwright MCP (step 15.3), @playwright/mcp 0.0.86 pinned (Apache-2.0), with the Chromium Playwright downloaded.
 * Headless, in-memory profile, and the browser may only open the dev server's own address
 * (checked: example.com → ERR_BLOCKED_BY_CLIENT). Snapshots go to the run folder, not the worktree (or they'd be committed).
 */
export function playwrightServer(devUrl: string, outputDir: string) {
  const u = new URL(devUrl);
  const origins = [`http://127.0.0.1:${u.port}`, `http://localhost:${u.port}`].join(";");
  return {
    type: "stdio" as const,
    command: process.execPath,
    args: [path.join(ROOT, "node_modules", "@playwright", "mcp", "cli.js"),
      "--headless", "--isolated", "--browser", "chromium", "--allowed-origins", origins, "--output-dir", outputDir],
  };
}

/**
 * The e2e-runner's Playwright tools. Deliberately NOT included: browser_evaluate and browser_run_code_unsafe
 * (run any code in the page; the docs call the latter "RCE-equivalent"), file upload, and network/storage tools.
 */
export const PLAYWRIGHT_TOOLS = [
  "browser_navigate", "browser_navigate_back", "browser_snapshot", "browser_click", "browser_type", "browser_fill_form",
  "browser_select_option", "browser_press_key", "browser_hover", "browser_wait_for", "browser_take_screenshot",
  "browser_console_messages", "browser_network_requests", "browser_handle_dialog", "browser_resize", "browser_tabs", "browser_close",
].map((t) => `mcp__playwright__${t}`);

/** @eslint/mcp 0.3.17 (Apache-2.0): one tool, lint-files({ filePaths: absolute paths }). Runs ESLint locally. */
export const ESLINT_TOOL = "mcp__eslint__lint-files";
export function eslintServer() {
  return {
    type: "stdio" as const,
    command: process.execPath,
    // Claude Code starts it in the run's cwd (the worktree), so ESLint finds the project's own config there.
    args: [path.join(ROOT, "node_modules", "@eslint", "mcp", "src", "mcp-cli.js")],
  };
}
