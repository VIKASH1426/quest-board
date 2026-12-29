// The runner's own checks (step 16.1): after the brain says "passed", the runner runs the project's
// test / typecheck / lint scripts itself. That costs no Claude usage. Only NEW failures go back to the brain:
// a check that also fails on the base commit is pre-existing and is just logged.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { maskSecrets } from "../store/mask";
import { baseBranch, branchFor, installDeps, npmCli, worktreeRoot } from "./worktree";

export const CHECK_SCRIPTS = ["test", "typecheck", "lint"] as const;
export const CHECK_TIMEOUT_MS = () => Number(process.env.QUEST_CHECK_TIMEOUT_MS) || 5 * 60_000;
/** Automatic "fix what the checks found" rounds per quest, before it goes to Vikash. */
export const MAX_CHECK_ROUNDS = 2;
export const CHECKS_FAILED_PREFIX = "Runner checks failed:";

export interface CheckResult { script: string; ok: boolean; output: string }

/** Which of test/typecheck/lint the project defines (npm's placeholder "no test specified" doesn't count). */
export function scriptsIn(dir: string): string[] {
  const pkg = path.join(dir, "package.json");
  if (!existsSync(/*turbopackIgnore: true*/ pkg)) return [];
  const scripts: Record<string, string> = JSON.parse(readFileSync(/*turbopackIgnore: true*/ pkg, "utf8")).scripts ?? {};
  return CHECK_SCRIPTS.filter((s) => scripts[s] && !/no test specified/.test(scripts[s]));
}

/** Run each script with npm (node.exe + npm's JS entry: no shell). Output is masked and cut to the last 1500 chars. */
export function runChecks(dir: string, scripts: string[]): CheckResult[] {
  return scripts.map((script) => {
    const r = spawnSync(process.execPath, [npmCli(), "run", script, "--silent"], {
      cwd: dir, encoding: "utf8", timeout: CHECK_TIMEOUT_MS(), windowsHide: true,
      env: { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" }, // CI=true: test runners don't wait in watch mode
    });
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() + (r.error ? `\n${r.error.message}` : "");
    return { script, ok: r.status === 0, output: maskSecrets(out.slice(-1500)) };
  });
}

/**
 * Results of the same scripts on the commit the quest branched from, run in a temporary detached worktree
 * (never Vikash's working copy). Cached per repo + commit, so it runs once per base commit.
 */
export async function baseChecks(repoPath: string, questId: number, scripts: string[]): Promise<CheckResult[]> {
  const git = (...a: string[]) => spawnSync("git", a, { cwd: repoPath, encoding: "utf8", windowsHide: true });
  const sha = git("merge-base", await baseBranch(repoPath), branchFor(questId)).stdout.trim();
  if (!sha) return scripts.map((script) => ({ script, ok: true, output: "(no base commit found)" }));
  const repoKey = createHash("sha256").update(path.resolve(repoPath).toLowerCase()).digest("hex").slice(0, 12);
  const cacheDir = path.join(process.env.QUEST_RUNS_DIR || path.join(ROOT, "data", "runs"), "base-checks");
  const cache = path.join(cacheDir, `${repoKey}-${sha}.json`);
  const cached: CheckResult[] = existsSync(/*turbopackIgnore: true*/ cache) ? JSON.parse(readFileSync(/*turbopackIgnore: true*/ cache, "utf8")) : [];
  const missing = scripts.filter((s) => !cached.some((c) => c.script === s));
  if (missing.length) {
    const dir = path.join(worktreeRoot(), path.basename(repoPath), `base-${sha.slice(0, 10)}`);
    if (!existsSync(/*turbopackIgnore: true*/ dir)) git("worktree", "add", "--detach", dir, sha);
    try {
      installDeps(dir);
      cached.push(...runChecks(dir, missing));
    } finally {
      git("worktree", "remove", "--force", dir);
    }
    mkdirSync(/*turbopackIgnore: true*/ cacheDir, { recursive: true });
    writeFileSync(/*turbopackIgnore: true*/ cache, JSON.stringify(cached, null, 2));
  }
  return scripts.map((s) => cached.find((c) => c.script === s)!);
}

export interface QuestChecks { ran: string[]; regressions: CheckResult[]; preExisting: string[]; summary: string }

/** Run the checks on the quest's worktree; compare failures with the base. */
export async function questChecks(repoPath: string, questId: number, worktree: string): Promise<QuestChecks> {
  const scripts = scriptsIn(worktree);
  const results = runChecks(worktree, scripts);
  const failed = results.filter((r) => !r.ok);
  const base = failed.length ? await baseChecks(repoPath, questId, failed.map((r) => r.script)) : [];
  const preExisting = failed.filter((r) => base.find((b) => b.script === r.script && !b.ok)).map((r) => r.script);
  const regressions = failed.filter((r) => !preExisting.includes(r.script));
  const mark = (r: CheckResult) => `${r.script} ${r.ok ? "✔" : preExisting.includes(r.script) ? "✘ (also fails on the base: pre-existing)" : "✘"}`;
  const summary = scripts.length ? `Runner checks (free): ${results.map(mark).join(", ")}.` : "Runner checks: no test/typecheck/lint scripts in package.json.";
  return { ran: scripts, regressions, preExisting, summary };
}
