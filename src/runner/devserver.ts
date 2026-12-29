// The project's dev server, for quests marked "Needs a browser" (step 15.3).
// The runner starts `npm run dev` in the quest's worktree on a free local port, waits until it answers,
// hands the URL to the run (Playwright may open only that address), and stops it when the run ends.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { killTree } from "./process";
import { npmCli } from "./worktree";

export const devServerWaitMs = () => Number(process.env.QUEST_DEVSERVER_WAIT_MS) || 90_000;

/** A port nothing is listening on right now (the OS picks it). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
  });
}

export type DevServer = { ok: true; url: string; port: number; stop: () => void } | { ok: false; error: string };

/**
 * Start `npm run dev` with both conventions for choosing a port: the PORT env var (Next.js, Create React App,
 * Express apps) and `--port` (Vite, Next.js). BROWSER=none stops tools from opening a window.
 */
export async function startDevServer(worktree: string): Promise<DevServer> {
  const pkg = path.join(worktree, "package.json");
  const scripts = existsSync(pkg) ? (JSON.parse(readFileSync(pkg, "utf8")).scripts ?? {}) : {};
  if (!scripts.dev) return { ok: false, error: "the project has no \"dev\" script in package.json" };

  const port = await freePort();
  const child = spawn(process.execPath, [npmCli(), "run", "dev", "--", "--port", String(port)], {
    cwd: worktree, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PORT: String(port), BROWSER: "none", HOST: "127.0.0.1" },
  });
  let output = "";
  let exited = false;
  child.stdout.on("data", (d) => { output = (output + d).slice(-2000); });
  child.stderr.on("data", (d) => { output = (output + d).slice(-2000); });
  child.on("exit", () => { exited = true; });
  const stop = () => killTree(child.pid);

  const deadline = Date.now() + devServerWaitMs();
  // Some dev servers listen only on "localhost" (which can mean ::1), so both are tried each round.
  while (Date.now() < deadline && !exited) {
    for (const host of ["127.0.0.1", "localhost"]) {
      try {
        await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(2000) });
        return { ok: true, url: `http://${host}:${port}`, port, stop }; // any HTTP answer means it's up
      } catch { /* not up yet */ }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  return { ok: false, error: exited ? `the dev server exited: ${output.trim().slice(-300)}` : `nothing answered on port ${port} within ${devServerWaitMs() / 1000}s` };
}
