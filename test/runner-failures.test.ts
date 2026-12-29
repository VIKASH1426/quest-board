// Runner failure handling, driven by a fake claude (test/fixtures/fake-claude.mjs): no real Claude usage.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Runner } from "../src/runner/runner";
import { readState, writeState } from "../src/runner/state";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-runner-test-"));
const repo = path.join(tmp, "repo");

beforeAll(() => {
  const git = (...a: string[]) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "README.md"), "test repo\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");

  Object.assign(process.env, {
    QUEST_REPO_ALLOWLIST: repo,
    QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"),
    QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "runner-state.json"),
    QUEST_OLLAMA_URL: "http://127.0.0.1:9", // closed port: runs never get ask_local, whatever is running on this PC
    QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
    QUEST_TIMEOUT_MS: "20000",
    QUEST_STUCK_MS: "300", // flag after 0.3s of silence, kill after 0.6s
    QUEST_PAUSE_MS: "60000",
  });
});

let store: QuestStore;
let runner: Runner;
beforeEach(() => {
  store = new QuestStore(openDb(":memory:"));
  runner = new Runner(store);
  writeState({ paused: null, resumeRequested: false });
});

const warRoomQuest = () => {
  const q = store.createQuest({ title: "test quest", repo_path: repo });
  return store.updateQuest(q.id, { status: "war_room" });
};
const errors = (id: number) => store.listEvents(id).filter((e) => e.type === "error").map((e) => e.summary);

describe("runner failure handling", () => {
  it("a crash retries once, then the quest falls with a clear reason", async () => {
    process.env.FAKE_CLAUDE_MODE = "crash";
    const q = warRoomQuest();

    await runner.runQuest(store.getQuest(q.id), "plan");
    expect(store.getQuest(q.id)).toMatchObject({ status: "war_room", attempts: 1, session_id: "fake-session-1" });
    expect(errors(q.id).at(-1)).toMatch(/Retrying once/);

    await runner.runQuest(store.getQuest(q.id), "plan");
    expect(store.getQuest(q.id)).toMatchObject({ status: "fallen", attempts: 2 });
    expect(errors(q.id).at(-1)).toMatch(/fake crash: the process fell over.*Already retried, so the quest has fallen/s);
  });

  it("a hang is flagged 'Lost in the dungeon', then stopped and retried", async () => {
    process.env.FAKE_CLAUDE_MODE = "hang";
    const q = warRoomQuest();
    const started = Date.now();

    await runner.runQuest(store.getQuest(q.id), "plan");

    expect(Date.now() - started).toBeLessThan(15_000); // killed by the watchdog, not the 20s timeout
    const errs = errors(q.id);
    expect(errs.some((e) => e.startsWith("Lost in the dungeon: no activity"))).toBe(true);
    expect(errs.at(-1)).toMatch(/Lost in the dungeon: .*stopped\. Retrying once\./);
    expect(store.getQuest(q.id)).toMatchObject({ status: "war_room", attempts: 1 });
  });

  it("a usage limit pauses the queue without using up the retry", async () => {
    process.env.FAKE_CLAUDE_MODE = "usage";
    const q = warRoomQuest();

    await runner.runQuest(store.getQuest(q.id), "plan");

    expect(store.getQuest(q.id)).toMatchObject({ status: "war_room", attempts: 0 });
    expect(errors(q.id).at(-1)).toMatch(/Usage limit reached\. The queue is paused/);
    expect(readState().paused?.reason).toMatch(/Usage limit/);
    expect(runner.isPaused()).toBe(true);

    writeState({ resumeRequested: true }); // the UI's "Resume now" button
    expect(runner.isPaused()).toBe(false);
    expect(readState().paused).toBeNull();
  });

  it("a run that hits its budget goes to Awaiting your seal (over budget), without a retry", async () => {
    process.env.FAKE_CLAUDE_MODE = "budget";
    const argsFile = path.join(tmp, "args.json");
    process.env.FAKE_CLAUDE_ARGS_FILE = argsFile;
    try {
      const q = warRoomQuest();
      await runner.runQuest(store.getQuest(q.id), "plan");

      const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
      expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("0.75"); // unknown difficulty → planning budget
      expect(store.getQuest(q.id)).toMatchObject({ status: "awaiting_seal", attempts: 0 });
      expect(errors(q.id).at(-1)).toMatch(/^Over budget: this run reached its \$0\.75 cap \(the quest has now spent \$0\.80\)/);
      // Tokens land on the per-model cost line (step 13.3).
      const costLine = store.listEvents(q.id).find((e) => e.summary === "est. cost: claude-sonnet-5-5");
      expect(costLine).toMatchObject({ cost_usd_est: 0.8, tokens_in: 100, tokens_out: 50, tokens_cache_read: 9000, tokens_cache_write: 1000 });

      // Nothing left: the next run isn't even started.
      store.updateQuest(q.id, { status: "war_room" }, "runner");
      rmSync(argsFile);
      await runner.runQuest(store.getQuest(q.id), "plan");
      expect(existsSync(argsFile)).toBe(false);
      expect(errors(q.id).at(-1)).toMatch(/^Over budget: spent \$0\.80 of the \$0\.75 quest budget, so the run wasn't started/);

      // Vikash raises it: the next run gets what's left and a "continue" prompt.
      store.raiseBudget(q.id);
      await runner.runQuest(store.getQuest(q.id), "plan");
      const args2: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
      expect(args2[args2.indexOf("--max-budget-usd") + 1]).toBe("0.70"); // 0.75 + 0.75 - 0.80
    } finally {
      delete process.env.FAKE_CLAUDE_ARGS_FILE;
    }
  });

  it("the daily budget stops new runs until 'Resume now', which overrides it for the rest of the day", async () => {
    process.env.FAKE_CLAUDE_MODE = "crash";
    process.env.QUEST_DAILY_BUDGET = "1";
    try {
      const q = warRoomQuest();
      // Another quest used up today's budget (this quest's own budget is untouched).
      const other = store.createQuest({ title: "earlier quest", repo_path: repo });
      store.addEvent(other.id, { agent: "brain", type: "result", summary: "est. cost: x", cost_usd_est: 1.2 });
      writeState({ dailyOverride: null });

      expect(await runner.tick()).toBe(false); // nothing started
      expect(store.getQuest(q.id)).toMatchObject({ status: "war_room", attempts: 0 });
      const paused = readState().paused!;
      expect(paused).toMatchObject({ kind: "daily" });
      expect(paused.reason).toMatch(/today's budget is used up \(est\. \$1\.20 of \$1\.00\)/);
      expect(new Date(paused.until).getHours()).toBe(0); // until local midnight

      writeState({ resumeRequested: true }); // "Resume now"
      expect(await runner.tick()).toBe(true); // the quest runs (and crashes: fake claude)
      expect(store.getQuest(q.id).attempts).toBe(1);
      expect(await runner.tick()).toBe(true); // still over budget, but overridden for today
      expect(readState().paused).toBeNull();
    } finally {
      delete process.env.QUEST_DAILY_BUDGET;
      writeState({ dailyOverride: null });
    }
  });

  it("Request changes (14.3): resumes the same session with Vikash's comment, at most twice", async () => {
    process.env.FAKE_CLAUDE_MODE = "listen";
    const stdinFile = path.join(tmp, "stdin.txt");
    process.env.FAKE_CLAUDE_STDIN_FILE = stdinFile;
    process.env.FAKE_CLAUDE_ARGS_FILE = path.join(tmp, "args.json");
    try {
      const q = store.createQuest({ title: "add median", repo_path: repo, difficulty: "silver" });
      store.db.prepare("UPDATE quests SET status = 'trial', report = 'done', session_id = 'fake-session-1' WHERE id = ?").run(q.id);

      expect(store.requestChanges(q.id, "Also handle an empty list.").status).toBe("ready");
      await runner.runQuest(store.getQuest(q.id), "execute");
      const prompt = readFileSync(stdinFile, "utf8");
      expect(prompt).toMatch(/asks for changes:\n\n<vikash_comment>\nAlso handle an empty list\.\n<\/vikash_comment>/);
      const args = JSON.parse(readFileSync(path.join(tmp, "args.json"), "utf8")) as string[];
      expect(args[args.indexOf("--resume") + 1]).toBe("fake-session-1");

      // The comment isn't repeated on the next run (it's older than that run).
      store.updateQuest(q.id, { status: "ready" }, "runner");
      await runner.runQuest(store.getQuest(q.id), "execute");
      expect(readFileSync(stdinFile, "utf8")).not.toMatch(/vikash_comment/);

      // Cap: two requests per quest.
      store.db.prepare("UPDATE quests SET status = 'trial', report = 'done' WHERE id = ?").run(q.id);
      store.requestChanges(q.id, "second");
      store.db.prepare("UPDATE quests SET status = 'trial' WHERE id = ?").run(q.id);
      expect(() => store.requestChanges(q.id, "third")).toThrow(/already asked for changes 2 times/);
      expect(() => store.requestChanges(q.id, "   ")).toThrow(); // blank is refused too
    } finally {
      delete process.env.FAKE_CLAUDE_STDIN_FILE;
      delete process.env.FAKE_CLAUDE_ARGS_FILE;
    }
  });

  it("refuses a repo that is not on the allowlist", async () => {
    const q = warRoomQuest();
    process.env.QUEST_REPO_ALLOWLIST = path.join(tmp, "somewhere-else");
    try {
      await runner.runQuest(store.getQuest(q.id), "plan");
    } finally {
      process.env.QUEST_REPO_ALLOWLIST = repo;
    }
    expect(store.getQuest(q.id).status).toBe("fallen");
    expect(errors(q.id).at(-1)).toMatch(/not on the repo allowlist/);
  });
});
