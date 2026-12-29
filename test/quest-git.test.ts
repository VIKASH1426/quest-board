// Git operations on a quest branch (steps 14.1-14.4), against real throwaway repos in the temp folder.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { manualMoveAction, mergeAction } from "../src/actions";
import { writeState } from "../src/runner/state";
import { ensureWorktree, mergeQuest, questDiff } from "../src/runner/worktree";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-git-test-"));
let n = 0;
const git = (cwd: string, ...a: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A fresh repo on main with one commit, and a quest branch (via a real worktree) with one change. */
async function repoWithQuest(change: Record<string, string>) {
  const repo = path.join(tmp, `repo-${++n}`);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "math.ts"), "export const add = (a: number, b: number) => a - b;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  const wt = await ensureWorktree(repo, 1);
  for (const [f, text] of Object.entries(change)) writeFileSync(path.join(wt.worktree, f), text);
  git(wt.worktree, "add", "-A");
  git(wt.worktree, "commit", "-q", "-m", "quest work");
  return { repo, worktree: wt.worktree };
}

beforeAll(() => {
  process.env.QUEST_WORKTREE_ROOT = path.join(tmp, "worktrees");
  process.env.QUEST_STATE_FILE = path.join(tmp, "runner-state.json");
});

describe("mergeQuest (14.2)", () => {
  const fixed = "export const add = (a: number, b: number) => a + b;\n";

  it("merges the quest branch into main with a merge commit", async () => {
    const { repo } = await repoWithQuest({ "math.ts": fixed });
    const r = await mergeQuest(repo, 1, "Merge quest #1: fix add");
    expect(r.base).toBe("main");
    expect(readFileSync(path.join(repo, "math.ts"), "utf8").replace(/\r\n/g, "\n")).toBe(fixed); // autocrlf may give CRLF
    expect(git(repo, "log", "-1", "--format=%s")).toBe("Merge quest #1: fix add");
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("refuses when Vikash has uncommitted changes, and touches nothing", async () => {
    const { repo } = await repoWithQuest({ "math.ts": fixed });
    writeFileSync(path.join(repo, "math.ts"), "// my own edit\n");
    const head = git(repo, "rev-parse", "HEAD");
    await expect(mergeQuest(repo, 1, "m")).rejects.toThrow(/uncommitted changes .*math\.ts/);
    expect(git(repo, "rev-parse", "HEAD")).toBe(head);
    expect(readFileSync(path.join(repo, "math.ts"), "utf8")).toBe("// my own edit\n");
  });

  it("refuses when his copy is on another branch", async () => {
    const { repo } = await repoWithQuest({ "math.ts": fixed });
    git(repo, "checkout", "-q", "-b", "experiment");
    await expect(mergeQuest(repo, 1, "m")).rejects.toThrow(/on branch "experiment"\. Check out "main" first/);
  });

  it("on a conflict, aborts the merge and names the files", async () => {
    const { repo } = await repoWithQuest({ "math.ts": fixed });
    writeFileSync(path.join(repo, "math.ts"), "export const add = (a: number, b: number) => b + a;\n");
    git(repo, "commit", "-q", "-am", "conflicting change on main");
    const head = git(repo, "rev-parse", "HEAD");
    await expect(mergeQuest(repo, 1, "m")).rejects.toThrow(/Merge conflict in: math\.ts\. The merge was undone/);
    expect(git(repo, "rev-parse", "HEAD")).toBe(head);
    expect(git(repo, "status", "--porcelain")).toBe(""); // no half-merged files left behind
  });
});

describe("mergeAction (14.2)", () => {
  const setup = async () => {
    const { repo } = await repoWithQuest({ "math.ts": "fixed\n" });
    process.env.QUEST_REPO_ALLOWLIST = repo;
    const s = new QuestStore(openDb(":memory:"));
    const q = s.createQuest({ title: "fix add", repo_path: repo });
    return { s, q, repo };
  };

  it("only a quest that passed the Trial; then it's Completed with the merge logged", async () => {
    const { s, q } = await setup();
    await expect(mergeAction(s, q.id)).rejects.toThrow(/passed the Trial/);
    s.db.prepare("UPDATE quests SET status = 'trial', report = 'ok' WHERE id = ?").run(q.id);
    const done = await mergeAction(s, q.id);
    expect(done.status).toBe("completed");
    expect(s.listEvents(q.id).at(-2)?.summary).toMatch(/^Merged quest\/1 into main \(merge commit \w+\)\./);
  });

  it("refuses while the runner is working on that quest", async () => {
    const { s, q } = await setup();
    s.db.prepare("UPDATE quests SET status = 'trial', report = 'ok' WHERE id = ?").run(q.id);
    writeState({ running: [{ questId: q.id, mode: "execute", since: new Date().toISOString() }] });
    try {
      await expect(mergeAction(s, q.id)).rejects.toThrow(/runner is working on this quest/);
    } finally { writeState({ running: [] }); }
  });
});

describe("cleanup (14.4)", () => {
  const setup = async () => {
    const { repo, worktree } = await repoWithQuest({ "math.ts": "fixed\n" });
    process.env.QUEST_REPO_ALLOWLIST = repo;
    const s = new QuestStore(openDb(":memory:"));
    const q = s.createQuest({ title: "fix add", repo_path: repo });
    s.db.prepare("UPDATE quests SET status = 'trial', report = 'ok', branch = 'quest/1', worktree_path = ? WHERE id = ?").run(worktree, q.id);
    const hasBranch = () => git(repo, "branch", "--list", "quest/1") !== "";
    const lastNote = () => s.listEvents(q.id).filter((e) => e.summary.startsWith("Cleanup:")).at(-1)?.summary;
    return { s, q, repo, worktree, hasBranch, lastNote };
  };

  it("Merge removes the worktree and deletes the (merged) branch", async () => {
    const { s, q, worktree, hasBranch, lastNote } = await setup();
    const done = await mergeAction(s, q.id);
    expect(done).toMatchObject({ status: "completed", worktree_path: null });
    expect(existsSync(worktree)).toBe(false);
    expect(hasBranch()).toBe(false);
    expect(lastNote()).toBe("Cleanup: removed the worktree, deleted branch quest/1.");
  });

  it("Abandon (reject) removes the worktree and force-deletes the unmerged branch", async () => {
    const { s, q, worktree, hasBranch } = await setup();
    expect(manualMoveAction(s, q.id, "fallen").status).toBe("fallen");
    expect(existsSync(worktree)).toBe(false);
    expect(hasBranch()).toBe(false);
  });

  it("Mark merged without a real merge keeps the branch (git branch -d refuses) and says so", async () => {
    const { s, q, worktree, hasBranch, lastNote } = await setup();
    expect(manualMoveAction(s, q.id, "completed").status).toBe("completed");
    expect(existsSync(worktree)).toBe(false);
    expect(hasBranch()).toBe(true);
    expect(lastNote()).toMatch(/kept branch quest\/1: git says it isn't merged yet/);
  });

  it("refuses illegal moves, as before", async () => {
    const { s, q } = await setup();
    expect(() => manualMoveAction(s, q.id, "war_room")).toThrow(/can't move a quest from "trial" to "war_room"/);
  });
});

describe("questDiff (14.1)", () => {
  it("shows what the quest branch changed since it split off main", async () => {
    const { repo } = await repoWithQuest({ "math.ts": "export const add = (a: number, b: number) => a + b;\n", "notes.md": "hello\n" });
    // A later commit on main must not show up as a quest change (three-dot diff).
    writeFileSync(path.join(repo, "other.ts"), "x\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "unrelated");

    const d = await questDiff(repo, 1);
    expect(d).toMatchObject({ base: "main", branch: "quest/1", exists: true });
    expect(d.files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ["math.ts", "modified", 1, 1],
      ["notes.md", "added", 1, 0],
    ]);
  });

  it("no branch yet → exists: false", async () => {
    const { repo } = await repoWithQuest({ "a.txt": "a\n" });
    expect(await questDiff(repo, 99)).toMatchObject({ exists: false, files: [] });
  });
});
