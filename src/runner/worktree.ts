// One git worktree + branch per quest, outside the repo, so agents never touch Vikash's working copy.
// A worktree is a second checkout of the same repo in another folder, on its own branch.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { simpleGit } from "simple-git";
import { RuleError } from "../store/store";
import { parseDiff } from "./diff";

// Overridable so tests can use a temp folder.
export const worktreeRoot = () => process.env.QUEST_WORKTREE_ROOT || path.join(homedir(), "Projects", ".quest-worktrees");

export const branchFor = (questId: number) => `quest/${questId}`;
export const worktreeFor = (repoPath: string, questId: number) =>
  path.join(worktreeRoot(), path.basename(repoPath), `quest-${questId}`);

/** The branch quests start from: main, else master, else whatever HEAD is. */
export async function baseBranch(repoPath: string): Promise<string> {
  const branches = await simpleGit(repoPath).branchLocal();
  if (branches.all.includes("main")) return "main";
  if (branches.all.includes("master")) return "master";
  return branches.current;
}

/** Create (or reuse) the quest's worktree. Returns its path and branch. `install: false` skips npm ci (docs-only work, 21.8). */
export async function ensureWorktree(repoPath: string, questId: number, opts: { install?: boolean } = {}): Promise<{ worktree: string; branch: string; created: boolean }> {
  const worktree = worktreeFor(repoPath, questId);
  const branch = branchFor(questId);
  if (existsSync(/*turbopackIgnore: true*/ worktree)) return { worktree, branch, created: false };

  const git = simpleGit(repoPath);
  const exists = (await git.branchLocal()).all.includes(branch);
  if (exists) await git.raw(["worktree", "add", worktree, branch]);
  else await git.raw(["worktree", "add", "-b", branch, worktree, await baseBranch(repoPath)]);

  if (opts.install !== false) installDeps(worktree);
  return { worktree, branch, created: true };
}

/**
 * Worktrees share git history but not node_modules, so install from the lockfile.
 * `npm ci` installs exactly what package-lock.json lists (nothing new), so it's not an "install" that needs a seal.
 * npm is a .cmd file on Windows, which Node won't start without a shell; so run npm's JS entry with node.exe.
 */
/** npm's JS entry next to node.exe: run it with node, so no shell is needed for npm.cmd. */
export const npmCli = () => path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");

export function installDeps(worktree: string): void {
  if (!existsSync(path.join(worktree, "package-lock.json"))) return;
  const r = spawnSync(process.execPath, [npmCli(), "ci", "--no-audit", "--no-fund", "--loglevel=error"], {
    cwd: worktree, encoding: "utf8", timeout: 5 * 60_000,
  });
  if (r.status !== 0) throw new Error(`npm ci failed in ${worktree}: ${(r.stderr || r.stdout || "").slice(0, 400)}`);
}

/** Commit everything the agents changed. Returns a short diff summary, or null if nothing changed. */
export async function commitAll(worktree: string, message: string): Promise<string | null> {
  const git = simpleGit(worktree);
  await git.add(["-A"]);
  const status = await git.status();
  if (status.staged.length === 0 && status.files.length === 0) return null;
  // Explicit identity: commits come from the runner, not from Vikash's git config.
  await git.raw(["-c", "user.name=Quest Board", "-c", "user.email=quest-board@localhost", "commit", "-m", message]);
  return (await git.raw(["show", "--stat", "--format=", "HEAD"])).trim();
}

/** Diff stat of the quest branch against where it started. */
export async function diffStat(repoPath: string, questId: number): Promise<string> {
  const base = await baseBranch(repoPath);
  return (await simpleGit(repoPath).raw(["diff", "--stat", `${base}...${branchFor(questId)}`])).trim();
}

/**
 * The quest's changes, per file (step 14.1): `git diff base...quest/<id>`, i.e. what the branch added since it
 * split off, ignoring anything that landed on the base later. Committed work only (the runner commits after each run).
 */
export async function questDiff(repoPath: string, questId: number): Promise<{ base: string; branch: string; exists: boolean } & ReturnType<typeof parseDiff>> {
  const git = simpleGit(repoPath);
  const branch = branchFor(questId);
  const base = await baseBranch(repoPath);
  if (!(await git.branchLocal()).all.includes(branch)) return { base, branch, exists: false, files: [], truncatedFiles: 0 };
  const text = await git.raw(["diff", "--find-renames", "--no-color", `${base}...${branch}`]);
  return { base, branch, exists: true, ...parseDiff(text) };
}

/**
 * Vikash's Merge button (step 14.2): merge quest/<id> into the base branch of HIS working copy.
 * Refuses (RuleError, nothing touched) when his copy has uncommitted tracked changes or isn't on the base
 * branch. On a conflict it runs `git merge --abort`, so his copy is exactly as before, and says which files clash.
 * Uses his own git identity: it's his merge.
 */
export async function mergeQuest(repoPath: string, questId: number, message: string): Promise<{ base: string; commit: string }> {
  const git = simpleGit(repoPath);
  const branch = branchFor(questId);
  const base = await baseBranch(repoPath);
  const branches = await git.branchLocal();
  if (!branches.all.includes(branch)) throw new RuleError(`There's no branch ${branch} to merge.`);
  if (branches.current !== base) {
    throw new RuleError(`Your copy of ${path.basename(repoPath)} is on branch "${branches.current}". Check out "${base}" first, then merge.`);
  }
  // Lines look like " M math.ts": keep the leading space (status columns), only drop the trailing newline.
  const dirty = (await git.raw(["status", "--porcelain", "--untracked-files=no"])).trimEnd();
  if (dirty) {
    const files = dirty.split(/\r?\n/).map((l) => l.slice(3)).slice(0, 8).join(", ");
    throw new RuleError(`You have uncommitted changes in ${repoPath} (${files}). Commit or stash them first, so the merge can't mix with your work.`);
  }
  // Plain git with an exit-code check, not simple-git's raw(): on a conflict git exits 1 but writes "CONFLICT"
  // to stdout with an empty stderr, and raw() then resolves as if the merge had worked (found in the tests).
  const run = (...a: string[]) => spawnSync("git", a, { cwd: repoPath, encoding: "utf8", windowsHide: true });
  const m = run("merge", "--no-ff", "--no-edit", "-m", message, branch);
  if (m.status !== 0) {
    const conflicted = (run("diff", "--name-only", "--diff-filter=U").stdout ?? "").trim();
    run("merge", "--abort"); // harmless if git refused before starting
    if (conflicted) {
      throw new RuleError(`Merge conflict in: ${conflicted.split(/\r?\n/).join(", ")}. The merge was undone, so your copy is as it was. ` +
        `Ask for changes (rebase the quest onto ${base}), or merge it yourself in your editor.`);
    }
    throw new RuleError(`git refused the merge: ${`${m.stderr}${m.stdout}`.trim().slice(0, 300)}`);
  }
  return { base, commit: (await git.revparse(["--short", "HEAD"])).trim() };
}

/**
 * Cleanup (step 14.4): remove the quest's worktree, then its branch.
 * "rejected": `git branch -D` (Vikash chose to throw the work away).
 * "merged":   `git branch -d`, which git refuses if the branch isn't merged, so unmerged work is never lost.
 * Returns a one-line note for the quest log. Never throws: the status move already happened.
 */
export function cleanupQuest(repoPath: string, questId: number, mode: "rejected" | "merged"): string {
  const run = (...a: string[]) => spawnSync("git", a, { cwd: repoPath, encoding: "utf8", windowsHide: true });
  const branch = branchFor(questId);
  const worktree = worktreeFor(repoPath, questId);
  const notes: string[] = [];
  if (existsSync(/*turbopackIgnore: true*/ worktree)) {
    // --force: the worktree only holds the runner's own checkout; everything worth keeping was committed after each run.
    const r = run("worktree", "remove", "--force", worktree);
    notes.push(r.status === 0 ? "removed the worktree" : `couldn't remove the worktree (${(r.stderr || "").trim().slice(0, 150)})`);
  }
  run("worktree", "prune"); // forget worktrees whose folder is already gone
  if (run("rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).status === 0) {
    const r = run("branch", mode === "rejected" ? "-D" : "-d", branch);
    notes.push(r.status === 0 ? `deleted branch ${branch}`
      : mode === "merged" ? `kept branch ${branch}: git says it isn't merged yet (delete it yourself if you're sure)`
      : `couldn't delete branch ${branch} (${(r.stderr || "").trim().slice(0, 150)})`);
  }
  return notes.length ? `Cleanup: ${notes.join(", ")}.` : "Cleanup: nothing to remove.";
}
