// PM checks through the real runner (step 21.7), with the fake claude in "pmcheck" mode: it starts the real
// task-board MCP server from the run's own config and records verdicts with the real tools. No Claude usage.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EXPORT_TITLE } from "../src/pm/export";
import { Runner } from "../src/runner/runner";
import { writeState } from "../src/runner/state";
import { dbPath } from "../src/config";
import { openDb } from "../src/store/db";
import { ProjectMap } from "../src/store/map";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-pmcheck-test-"));
const repo = path.join(tmp, "tip-app");
let n = 0;

beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "README.md"), "tip app\n");
  spawnSync("git", ["add", "-A"], { cwd: repo });
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], { cwd: repo });
  Object.assign(process.env, {
    QUEST_REPO_ALLOWLIST: repo,
    QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees"),
    QUEST_RUNS_DIR: path.join(tmp, "runs"),
    QUEST_STATE_FILE: path.join(tmp, "runner-state.json"),
    QUEST_OLLAMA_URL: "http://127.0.0.1:9",
    QUEST_CLAUDE_CMD: JSON.stringify([process.execPath, path.resolve("test/fixtures/fake-claude.mjs")]),
    FAKE_CLAUDE_MODE: "pmcheck",
    QUEST_DAILY_BUDGET: "5",
  });
});

let store: QuestStore;
let map: ProjectMap;
let runner: Runner;
beforeEach(() => {
  // A file DB (not :memory:): the MCP server runs in another process and must see the same data.
  process.env.QUEST_DB = path.join(tmp, `quests-${++n}.db`);
  store = new QuestStore(openDb(dbPath()));
  map = new ProjectMap(store);
  runner = new Runner(store);
  writeState({ paused: null, resumeRequested: false, dailyOverride: null });
});

const lastCheck = () => [...map.messages(repo)].reverse().find((m) => m.role === "check")?.text;

/** One flow, one quest serving it, approved; the quest merged so the flow is done. */
function doneFlow() {
  const flow = map.addItem(repo, { kind: "flow", title: "Split a bill", why: "The point", acceptance: "$100, 10%, 3 people → $36.67, $36.67, $36.66" });
  const q = map.addItem(repo, { kind: "quest", title: "Tip maths", why: "Needed" });
  map.link(q.id, flow.id, "serves");
  const { posted } = map.approve(repo);
  for (const s of ["war_room", "awaiting_seal", "trial", "completed"] as const) store.updateQuest(posted[0].id, { status: s });
  return flow;
}

describe("PM checks in the runner", () => {
  it("a done flow is checked automatically: ✔ recorded, result in the chat, cost counted, checkout cleaned up", async () => {
    process.env.FAKE_CHECK_VERDICT = "works";
    const flow = doneFlow();
    expect(await runner.tick()).toBe(true);
    expect(map.item(flow.id)).toMatchObject({ status: "checked_ok", check_note: "✔ all acceptance checks passed" });
    const [check] = map.checks(repo);
    expect(check).toMatchObject({ trigger: "auto", status: "done", cost_usd_est: 0.12, summary: "1 flow: ✔" });
    expect(lastCheck()).toMatch(/^PM check of F\d+ "Split a bill" \(auto\), est\. \$0\.12:\nF\d+ "Split a bill": ✔ all acceptance checks passed$/);
    expect(store.spentSince(new Date(0))).toBeCloseTo(0.12);
    // The result went into the project's docs, on a quest branch waiting for the merge (21.8).
    const exp = store.listQuests().find((q) => q.title === EXPORT_TITLE)!;
    expect(exp).toMatchObject({ status: "trial" });
    expect(spawnSync("git", ["show", `quest/${exp.id}:docs/plan.md`], { cwd: repo, encoding: "utf8" }).stdout).toContain("Last PM check");
    // The temporary checkout of main is gone, and the flow isn't checked again.
    expect(readdirSync(path.join(tmp, "worktrees", "tip-app")).filter((d) => d.startsWith("pm-check-"))).toEqual([]);
    expect(await runner.tick()).toBe(false);
  }, 60_000);

  it("Check now on the whole project: a broken flow gets ✘ and a fix proposal (a draft, not posted)", async () => {
    process.env.FAKE_CHECK_VERDICT = "broken";
    map.setAutoCheck(repo, false);
    const flow = doneFlow();
    expect(await runner.tick()).toBe(false); // auto-check is off
    map.queueCheck(repo, null, "manual");
    expect(await runner.tick()).toBe(true);
    expect(map.item(flow.id).status).toBe("checked_fail");
    const fix = map.items(repo).find((i) => i.title === "Give the leftover cent to the first person")!;
    expect(fix).toMatchObject({ kind: "quest", status: "draft", quest_id: null });
    expect(map.links(repo)).toContainEqual(expect.objectContaining({ from_id: fix.id, to_id: flow.id, kind: "serves" }));
    expect(store.listQuests().filter((q) => q.title !== EXPORT_TITLE)).toHaveLength(1); // nothing posted without Vikash
    expect(lastCheck()).toMatch(/whole project \(manual\)[\s\S]*✘ 3 people got[\s\S]*Fix proposed \(a draft: approve the map to post it\): Q\d+ "Give the leftover cent/);
  }, 60_000);

  it("a flow the PM didn't give a verdict gets '?' with the reason, and stays approved", async () => {
    process.env.FAKE_CHECK_VERDICT = "none";
    const flow = doneFlow();
    await runner.tick();
    expect(map.item(flow.id)).toMatchObject({ status: "approved", check_note: "? The check run ended without a verdict for this flow." });
    expect(map.checks(repo)[0].status).toBe("done");
  }, 60_000);

  it("the daily budget holds checks back too", async () => {
    doneFlow();
    map.addMessage(repo, "pm", "(expensive)", 6);
    expect(await runner.tick()).toBe(false);
    expect(map.checks(repo)[0].status).toBe("queued");
    expect(existsSync(path.join(tmp, "worktrees", "tip-app", `pm-check-${map.checks(repo)[0].id}`))).toBe(false);
  }, 60_000);
});
