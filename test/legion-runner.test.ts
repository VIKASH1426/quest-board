// The Legion follows the REAL runner: the runner (unchanged) drives a fake claude that streams a run with
// subagents (FAKE_CLAUDE_MODE=legion); the events it logs go through the presence source and reducer.
// No Claude usage.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Runner } from "../src/runner/runner";
import { writeState } from "../src/runner/state";
import { readEventsAfter, readSnapshot } from "../src/presence/source";
import { EMPTY_PRESENCE, reduce, reduceAll, type PresenceState } from "../src/presence/reducer";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "legion-runner-"));
const repo = path.join(tmp, "fitness-app");

beforeAll(() => {
  const git = (...a: string[]) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "README.md"), "teh fitness app\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  Object.assign(process.env, {
    QUEST_REPO_ALLOWLIST: repo,
    QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"),
    QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "runner-state.json"),
    QUEST_OLLAMA_URL: "http://127.0.0.1:9",
    QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
    QUEST_TIMEOUT_MS: "20000",
    FAKE_CLAUDE_MODE: "legion",
    FAKE_CLAUDE_DELAY_MS: "40",
  });
  writeState({ paused: null, resumeRequested: false });
});

describe("the Legion follows the real runner", () => {
  it("rise, work, return: the reducer replays the runner's own quest log", async () => {
    const store = new QuestStore(openDb(":memory:"));
    const q = store.createQuest({ title: "Fix the README typo", repo_path: repo, difficulty: "bronze" });
    store.updateQuest(q.id, { status: "war_room" });
    store.sealDecision(store.requestApproval(q.id, "plan", "fix it").id, true);
    const start = readSnapshot(store);

    await new Runner(store).tick(); // one execute run (the fake never completes the quest, so it ends Ready for a retry)

    // Replay what the room would have received, one event at a time, and record each agent's states.
    const { events } = readEventsAfter(store, start.lastId);
    const seen: Record<string, string[]> = {};
    let s: PresenceState = reduce(EMPTY_PRESENCE, { kind: "world", world: { ...start.world, running: [{ questId: q.id, mode: "execute", since: start.world.at }] } });
    for (const e of events) {
      s = reduce(s, { kind: "events", events: [e] });
      for (const p of s.posts) {
        const list = (seen[p.agent] ??= []);
        if (list.at(-1) !== p.state) list.push(p.state);
      }
    }
    expect(seen["quick-fixer"]).toEqual(["rising", "working", "returning"]);
    expect(seen["test-runner"]).toEqual(["rising", "working", "returning"]);
    const lines = s.log.map((l) => `${l.agent ?? ""} ${l.text}`);
    expect(lines).toContain("quick-fixer started editing README.md in fitness-app");
    expect(lines).toContain("test-runner started running tests in fitness-app");
    expect(lines).toContain("test-runner finished in fitness-app: all green");
    expect(JSON.stringify(events)).not.toContain("C:\\\\demo"); // paths were stripped before leaving the server

    // A fresh snapshot after the run (as on a page refresh): nobody is left working.
    const after = readSnapshot(store);
    const fresh = reduceAll([{ kind: "world", world: after.world }, { kind: "events", events: after.events }, { kind: "world", world: after.world }]);
    expect(fresh.posts.filter((p) => p.state === "working" || p.state === "rising")).toEqual([]);
  }, 30_000);
});
