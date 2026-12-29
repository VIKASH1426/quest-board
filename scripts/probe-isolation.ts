// One-off probe: does --safe-mode keep CLAUDE.md out while --agents and --mcp-config still work?
// Usage: npx tsx scripts/probe-isolation.ts
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { writeRunFiles } from "../src/runner/claude-args";

const { mcpConfig, agentsFile } = writeRunFiles(0);
const args = [
  "-p", "--model", "haiku", "--max-turns", "1", "--output-format", "stream-json", "--verbose",
  "--setting-sources", "project,local", "--strict-mcp-config", "--mcp-config", mcpConfig, "--agents", agentsFile,
];
const r = spawnSync("claude", args, {
  cwd: path.join(homedir(), "Projects", "quest-sandbox"),
  input: "Answer in one line each: (1) Do your instructions mention a person named Vikash? yes/no. (2) Do you have any mcp__task-board tools? yes/no.",
  encoding: "utf8",
});
const lines = r.stdout.split(/\r?\n/).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const init = lines.find((m) => m.subtype === "init");
if (!init) { console.log(r.stdout.slice(0, 600), r.stderr.slice(0, 600)); process.exit(1); }
console.log("agents:", init.agents.join(","));
console.log("mcp:", JSON.stringify(init.mcp_servers));
console.log("plugins:", init.plugins?.length, "skills:", init.skills?.length, "hooks:", lines.filter((m) => m.subtype === "hook_started").length);
console.log("answer:", lines.filter((m) => m.type === "result").pop()?.result);
