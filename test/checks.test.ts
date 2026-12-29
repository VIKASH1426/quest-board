// Step 16.1: the runner's own checks, on a real temp repo whose npm scripts pass or fail on purpose.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CHECKS_FAILED_PREFIX, questChecks, scriptsIn } from "../src/runner/checks";
import { Runner } from "../src/runner/runner";
import { writeState } from "../src/runner/state";
import { ensureWorktree } from "../src/runner/worktree";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-checks-test-"));
const PASS = 'node -e ""';
const FAIL = (msg: string) => `node -e "console.error('${msg}'); process.exit(1)"`;
const pkg = (scripts: Record<string, string>) => JSON.stringify({ name: "t", version: "1.0.0", private: true, scripts }, null, 2);
const git = (cwd: string, ...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });

let n = 0;
/** main: test fails already (pre-existing), typecheck passes. The quest branch breaks typecheck. */
async function setup() {
  const repo = path.join(tmp, `repo-${++n}`);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "package.json"), pkg({ test: FAIL("old failure"), typecheck: PASS }));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  const wt = await ensureWorktree(repo, 1);
  writeFileSync(path.join(wt.worktree, "package.json"), pkg({ test: FAIL("old failure"), typecheck: FAIL("TS2322 api_key=abcdefgh12345") }));
  git(wt.worktree, "commit", "-q", "-am", "quest work");
  return { repo, worktree: wt.worktree };
}

beforeAll(() => {
  Object.assign(process.env, {
    QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"), QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "state.json"), QUEST_OLLAMA_URL: "http://127.0.0.1:9",
  });
});

describe("runner checks (16.1)", () => {
  it("finds the project's test/typecheck/lint scripts, ignoring npm's placeholder test", () => {
    const dir = mkdtempSync(path.join(tmp, "pkg-"));
    writeFileSync(path.join(dir, "package.json"), pkg({ test: 'echo "Error: no test specified" && exit 1', lint: "eslint .", build: "tsc" }));
    expect(scriptsIn(dir)).toEqual(["lint"]);
  });

  it("separates new failures from ones that already fail on the base commit; output is masked", async () => {
    const { repo, worktree } = await setup();
    const c = await questChecks(repo, 1, worktree);
    expect(c.ran).toEqual(["test", "typecheck"]);
    expect(c.preExisting).toEqual(["test"]);
    expect(c.regressions.map((r) => r.script)).toEqual(["typecheck"]);
    expect(c.regressions[0].output).toContain("TS2322 api_key=[masked]");
    expect(c.summary).toBe("Runner checks (free): test ✘ (also fails on the base: pre-existing), typecheck ✘.");
    // The base result is cached per commit, and the temporary base worktree is gone.
    expect(git(repo, "worktree", "list").stdout.trim().split("\n")).toHaveLength(2); // repo + quest worktree only
  }, 60_000);

  it("a regression sends the quest back to Ready with only the failures; the next run gets them; capped at 2 rounds", async () => {
    const { repo, worktree } = await setup();
    process.env.QUEST_REPO_ALLOWLIST = repo;
    Object.assign(process.env, {
      QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
      FAKE_CLAUDE_MODE: "listen", FAKE_CLAUDE_STDIN_FILE: path.join(tmp, "stdin.txt"), QUEST_STUCK_MS: "60000",
    });
    writeState({ paused: null, running: [] });
    const s = new QuestStore(openDb(":memory:"));
    const runner = new Runner(s);
    const q = s.createQuest({ title: "t", repo_path: repo, difficulty: "silver" });
    s.db.prepare("UPDATE quests SET status = 'trial', report = 'passed', session_id = 'sess', branch = 'quest/1', worktree_path = ? WHERE id = ?").run(worktree, q.id);

    await runner.checkAfterPass(s.getQuest(q.id), worktree);
    expect(s.getQuest(q.id).status).toBe("ready");
    const failed = s.lastEventWith(q.id, CHECKS_FAILED_PREFIX)!.summary;
    expect(failed).toMatch(/^Runner checks failed: typecheck\n--- npm run typecheck ---\n/);
    expect(failed).not.toContain("old failure"); // pre-existing failures aren't sent to the brain

    await runner.runQuest(s.getQuest(q.id), "execute");
    expect(readFileSync(path.join(tmp, "stdin.txt"), "utf8")).toMatch(/<check_output>\ntypecheck\n--- npm run typecheck ---[\s\S]*TS2322/);

    // Round 2, then the cap hands it to Vikash.
    s.db.prepare("UPDATE quests SET status = 'trial' WHERE id = ?").run(q.id);
    await runner.checkAfterPass(s.getQuest(q.id), worktree);
    s.db.prepare("UPDATE quests SET status = 'trial' WHERE id = ?").run(q.id);
    await runner.checkAfterPass(s.getQuest(q.id), worktree);
    expect(s.getQuest(q.id).status).toBe("awaiting_seal");
    delete process.env.FAKE_CLAUDE_STDIN_FILE;
  }, 90_000);
});
