// Central settings. Reads .env (if present) with Node's built-in loader. No extra package needed.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Repo root: walk up from this file until we find our own package.json. Walking up (instead of a
 * fixed "..") also works when Next.js bundles this file into .next/server/...
 */
function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkg = path.join(dir, "package.json");
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name === "quest-board") return dir;
    const up = path.dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
}
export const ROOT = findRoot();

const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const SANDBOX_REPO = path.join(homedir(), "Projects", "quest-sandbox");

export function dbPath(): string {
  return process.env.QUEST_DB || path.join(ROOT, "data", "quests.db");
}

/** Normalise a Windows path so "c:/x/" and "C:\\x" compare equal. */
export function normalizeRepoPath(p: string): string {
  return path.resolve(p).replace(/[\\/]+$/, "").toLowerCase();
}

/** Repos agents may work on, as written in .env (for display). Safe default: the sandbox only. */
export function allowedRepos(): string[] {
  const raw = process.env.QUEST_REPO_ALLOWLIST || SANDBOX_REPO;
  return raw.split(";").map((s) => s.trim()).filter(Boolean);
}

/** Same list, normalised for comparison. */
export function repoAllowlist(): string[] {
  return allowedRepos().map(normalizeRepoPath);
}

export function isRepoAllowed(p: string): boolean {
  return repoAllowlist().includes(normalizeRepoPath(p));
}
