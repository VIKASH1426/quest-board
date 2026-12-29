// Step 15.2: the ESLint MCP server, scoped to the reviewer. The last test starts the real server (no Claude usage).
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { loadAgents, withEslintForReviewer } from "../src/runner/agents";
import { buildArgs } from "../src/runner/claude-args";
import { ESLINT_TOOL, eslintServer, projectUsesEslint } from "../src/runner/mcp-extras";

const project = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "quest-eslint-"));
  writeFileSync(path.join(dir, "eslint.config.mjs"), 'export default [{ rules: { "no-unused-vars": "error" } }];\n');
  writeFileSync(path.join(dir, "bad.js"), "const unused = 1;\n");
  return dir;
};

describe("ESLint MCP for the reviewer (15.2)", () => {
  it("is on only for projects with a flat ESLint config", () => {
    expect(projectUsesEslint(project())).toBe(true);
    expect(projectUsesEslint(mkdtempSync(path.join(os.tmpdir(), "quest-noeslint-")))).toBe(false);
  });

  it("only the reviewer gets the server and its tool", () => {
    const party = withEslintForReviewer(loadAgents());
    expect(party.reviewer.tools).toContain(ESLINT_TOOL);
    expect(party.reviewer.mcpServers).toEqual([{ eslint: eslintServer() }]);
    for (const [name, def] of Object.entries(party)) if (name !== "reviewer") expect(def.mcpServers).toBeUndefined();
    expect(eslintServer().command).toBe(process.execPath); // node.exe, never npx (no download during a run)
  });

  it("the run allows its one tool only when it's on", () => {
    const base = { mode: "execute" as const, questId: 1, mcpConfig: "m", agentsFile: "a" };
    expect(buildArgs({ ...base, eslint: true })).toContain(ESLINT_TOOL);
    expect(buildArgs(base)).not.toContain(ESLINT_TOOL);
  });

  it("the real server lints a file using the project's own config (started in the project folder)", async () => {
    const dir = project();
    const s = eslintServer();
    const client = new Client({ name: "quest-board-test", version: "1" });
    await client.connect(new StdioClientTransport({ command: s.command, args: s.args, cwd: dir, stderr: "ignore" }));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(["lint-files"]);
      const r = await client.callTool({ name: "lint-files", arguments: { filePaths: [path.join(dir, "bad.js")] } });
      expect(JSON.stringify(r.content)).toContain("no-unused-vars");
    } finally {
      await client.close();
    }
  }, 30_000);
});
