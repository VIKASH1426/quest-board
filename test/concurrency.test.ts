// Step 18.3: two quests at once, never two in the same repo. Fake claude ("slow" mode), no Claude usage.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { concurrency, Runner } from "../src/runner/runner";
import { readState, writeState } from "../src/runner/state";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-concurrency-test-"));
function repo(name: string) {
  const dir = path.join(tmp, name);
  spawnSync("git", ["init", "-q", "-b", "main", dir]);
  writeFileSync(path.join(dir, "README.md"), "x\n");
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"], { cwd: dir });
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}
const repoA = repo("repo-a");
const repoB = repo("repo-b");

beforeAll(() => {
  Object.assign(process.env, {
    QUEST_REPO_ALLOWLIST: `${repoA};${repoB}`, QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"), QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "state.json"), QUEST_OLLAMA_URL: "http://127.0.0.1:9", QUEST_STUCK_MS: "60000",
    QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
    FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_DELAY_MS: "1500",
  });
});
afterEach(() => { delete process.env.QUEST_CONCURRENCY; });

/** Run the real loop until every quest has fallen (each slow run "fails", is retried once, then falls). Returns the max overlap. */
async function runAll(repos: string[]) {
  writeState({ paused: null, running: [] });
  const s = new QuestStore(openDb(":memory:"));
  const ids = repos.map((r, i) => {
    const q = s.createQuest({ title: `q${i}`, repo_path: r });
    return s.updateQuest(q.id, { status: "war_room" }).id;
  });
  const signal = { stop: false };
  const loop = new Runner(s).loop(signal);
  let maxRunning = 0;
  const seen = new Set<string>();
  while (!ids.every((id) => s.getQuest(id).status === "fallen")) {
    const running = readState().running;
    maxRunning = Math.max(maxRunning, running.length);
    if (running.length > 1) seen.add(running.map((r) => r.questId).sort().join("+"));
    await new Promise((r) => setTimeout(r, 100));
  }
  signal.stop = true;
  await loop;
  return { maxRunning, seen, final: readState().running };
}

describe("concurrency (18.3)", () => {
  it("runs two quests in different repos at the same time", async () => {
    const r = await runAll([repoA, repoB]);
    expect(r.maxRunning).toBe(2);
    expect(r.seen.has("1+2")).toBe(true);
    expect(r.final).toEqual([]); // nothing left marked as running
  }, 60_000);

  it("never runs two quests in the same repo at once", async () => {
    const r = await runAll([repoA, repoA]);
    expect(r.maxRunning).toBe(1);
  }, 60_000);

  it("QUEST_CONCURRENCY=1 goes back to one at a time", async () => {
    process.env.QUEST_CONCURRENCY = "1";
    const r = await runAll([repoA, repoB]);
    expect(r.maxRunning).toBe(1);
  }, 60_000);

  it("is capped at the approved 2", () => {
    expect(concurrency()).toBe(2);
    for (const [v, want] of [["1", 1], ["2", 2], ["3", 2], ["10", 2], ["0", 2], ["junk", 2]] as const) {
      process.env.QUEST_CONCURRENCY = v;
      expect(concurrency()).toBe(want);
    }
  });
});
