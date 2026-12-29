// Shared process helpers for the runner (and the PM chat, step 21.4).
import { spawnSync } from "node:child_process";

/** Which executable to run. Overridable (QUEST_CLAUDE_CMD='["node","fake.mjs"]') for crash/hang tests. */
export function claudeCommand(): { cmd: string; pre: string[] } {
  const raw = process.env.QUEST_CLAUDE_CMD;
  if (!raw) return { cmd: "claude", pre: [] }; // claude.exe on PATH; no shell needed
  const [cmd, ...pre] = JSON.parse(raw) as string[];
  return { cmd, pre };
}

/** Kill a process and all its children (subagents, test runs, dev servers). Windows needs taskkill /T for the tree. */
export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  else process.kill(-pid, "SIGKILL");
}
