// Step 15.3: "Needs a browser". Real dev server (a tiny Node app), real Playwright MCP and Chromium; no Claude usage.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadAgents, withPlaywrightForE2E } from "../src/runner/agents";
import { startDevServer } from "../src/runner/devserver";
import { PLAYWRIGHT_TOOLS, playwrightServer } from "../src/runner/mcp-extras";
import { Runner } from "../src/runner/runner";
import { writeState } from "../src/runner/state";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-browser-test-"));
// A dev server that honours both port conventions the runner uses: PORT env and "--port N".
const SERVER = `const http = require("http");
const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : process.env.PORT);
http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<title>Recipe box</title><h1>Recipes</h1>"); }).listen(port, "127.0.0.1");
`;
let n = 0;
function project(scripts: Record<string, string> | null, init = false) {
  const dir = path.join(tmp, `app-${++n}`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, "server.cjs"), SERVER);
  if (scripts) writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", private: true, scripts }));
  if (init) {
    const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "init");
  }
  return dir;
}
const answers = async (url: string) => { try { await fetch(url, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; } };

beforeAll(() => { process.env.QUEST_DEVSERVER_WAIT_MS = "20000"; });

describe("dev server (15.3)", () => {
  it("starts `npm run dev` on a free port, answers, and stops completely", async () => {
    const dev = await startDevServer(project({ dev: "node server.cjs" }));
    if (!dev.ok) throw new Error(dev.error);
    expect(dev.url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
    expect(await answers(dev.url)).toBe(true);
    dev.stop();
    await new Promise((r) => setTimeout(r, 500));
    expect(await answers(dev.url)).toBe(false); // the whole tree (npm → node) was killed
  }, 30_000);

  it("no dev script, or a crashing one, gives a clear reason", async () => {
    expect(await startDevServer(project({ test: "x" }))).toEqual({ ok: false, error: 'the project has no "dev" script in package.json' });
    const r = await startDevServer(project({ dev: "node -e \"console.error('boom'); process.exit(1)\"" }));
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toMatch(/exited: .*boom/s);
  }, 30_000);
});

describe("Playwright for the e2e-runner only (15.3)", () => {
  it("only the e2e-runner gets it, without the run-any-code tools", () => {
    const party = withPlaywrightForE2E(loadAgents(), "http://127.0.0.1:5555", "C:\\runs\\1\\playwright");
    expect(party["e2e-runner"].tools).toEqual(expect.arrayContaining(PLAYWRIGHT_TOOLS));
    expect(party["e2e-runner"].tools!.some((t) => /evaluate|run_code|file_upload/.test(t))).toBe(false);
    expect(party["e2e-runner"].prompt).toContain("http://127.0.0.1:5555");
    for (const [name, def] of Object.entries(party)) if (name !== "e2e-runner") expect(def.mcpServers).toBeUndefined();
    const args = (party["e2e-runner"].mcpServers![0].playwright as { args: string[] }).args;
    expect(args).toEqual(expect.arrayContaining(["--headless", "--isolated", "--browser", "chromium",
      "--allowed-origins", "http://127.0.0.1:5555;http://localhost:5555", "--output-dir", "C:\\runs\\1\\playwright"]));
  });

  it("end to end: real Playwright + Chromium open the dev server, and nothing else", async () => {
    const dev = await startDevServer(project({ dev: "node server.cjs" }));
    if (!dev.ok) throw new Error(dev.error);
    const s = playwrightServer(dev.url, path.join(tmp, "pw-out"));
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StdioClientTransport({ command: s.command, args: s.args, stderr: "ignore" }));
    try {
      const text = (r: unknown) => JSON.stringify((r as { content: unknown }).content);
      expect(text(await client.callTool({ name: "browser_navigate", arguments: { url: `${dev.url}/` } }))).toContain("Page Title: Recipe box");
      expect(text(await client.callTool({ name: "browser_navigate", arguments: { url: "https://example.com/" } }))).toContain("ERR_BLOCKED_BY_CLIENT");
    } finally {
      await client.close();
      dev.stop();
    }
  }, 90_000);

  it("the runner starts the server for a 'needs a browser' quest, wires it into the run, and stops it after", async () => {
    const repo = project({ dev: "node server.cjs" }, true);
    Object.assign(process.env, {
      QUEST_REPO_ALLOWLIST: repo, QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"), QUEST_RUNS_DIR: path.join(tmp, "runs"),
      QUEST_STATE_FILE: path.join(tmp, "state.json"), QUEST_OLLAMA_URL: "http://127.0.0.1:9", QUEST_STUCK_MS: "60000",
      QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
      FAKE_CLAUDE_MODE: "listen", FAKE_CLAUDE_STDIN_FILE: path.join(tmp, "stdin.txt"), FAKE_CLAUDE_ARGS_FILE: path.join(tmp, "args.json"),
    });
    writeState({ paused: null, running: [] });
    const s = new QuestStore(openDb(":memory:"));
    const q = s.createQuest({ title: "Check the recipe page", repo_path: repo, needs_browser: true });
    s.db.prepare("UPDATE quests SET status = 'ready' WHERE id = ?").run(q.id);
    try {
      await new Runner(s).runQuest(s.getQuest(q.id), "execute");
      const up = s.listEvents(q.id).find((e) => e.summary.startsWith("Dev server up at"))!.summary;
      const url = /at (http:\/\/\S+) for/.exec(up)![1];
      expect(readFileSync(path.join(tmp, "stdin.txt"), "utf8")).toContain(`The app is running at ${url}`);
      expect(JSON.parse(readFileSync(path.join(tmp, "args.json"), "utf8"))).toContain("mcp__playwright__browser_navigate");
      const agents = JSON.parse(readFileSync(path.join(tmp, "runs", String(q.id), "agents.json"), "utf8"));
      expect(agents["e2e-runner"].mcpServers[0].playwright.args).toContain(`http://127.0.0.1:${new URL(url).port};http://localhost:${new URL(url).port}`);
      expect(await answers(url)).toBe(false); // stopped after the run
      expect(existsSync(path.join(tmp, "worktrees"))).toBe(true);
    } finally {
      for (const k of ["FAKE_CLAUDE_STDIN_FILE", "FAKE_CLAUDE_ARGS_FILE"]) delete process.env[k];
    }
  }, 120_000);
});
