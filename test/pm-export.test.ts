// Docs export (step 21.8) on a real temp repo: marked sections on a quest branch, never main; reuse; no-op when unchanged.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { END, exportMapDocs, START, upsertSection } from "../src/pm/export";
import { openDb } from "../src/store/db";
import { ProjectMap } from "../src/store/map";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-export-test-"));
let repo: string;
let n = 0;
const git = (...a: string[]) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
const show = (ref: string, rel: string) => git("show", `${ref}:${rel}`).stdout.replace(/\r\n/g, "\n");

let store: QuestStore;
let map: ProjectMap;
beforeEach(() => {
  repo = path.join(tmp, `app-${++n}`);
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(path.join(repo, "docs", "plan.md"), "# Plan\n\n- [x] 0. Docs\n\n## Learnings\n- keep me\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  Object.assign(process.env, { QUEST_REPO_ALLOWLIST: repo, QUEST_WORKTREE_ROOT: path.join(tmp, "worktrees") });
  store = new QuestStore(openDb(":memory:"));
  map = new ProjectMap(store);
});

describe("docs export", () => {
  it("upsertSection replaces only the marked block, appends when missing, keeps CRLF", () => {
    expect(upsertSection(null, "body", "Plan")).toBe(`# Plan\n\n${START}\nbody\n${END}\n`);
    const once = upsertSection("# Plan\r\n\r\nmine\r\n", "v1", "Plan");
    expect(once).toBe(`# Plan\r\n\r\nmine\r\n\r\n${START}\r\nv1\r\n${END}\r\n`);
    expect(upsertSection(once + "after\r\n", "v2", "Plan")).toBe(`# Plan\r\n\r\nmine\r\n\r\n${START}\r\nv2\r\n${END}\r\nafter\r\n`);
  });

  it("writes the approved map (not drafts) into docs/ on a quest branch waiting for the merge; main is untouched", async () => {
    const f = map.addItem(repo, { kind: "flow", title: "Split a \"bill\"", why: "The point", details: "Type the bill, pick a tip.", acceptance: "$100, 10%, 3 → 36.67/36.67/36.66" });
    const q = map.addItem(repo, { kind: "quest", title: "Tip maths", why: "Needed first" });
    const d = map.addItem(repo, { kind: "decision", title: "Whole cents", why: "No float errors" });
    map.link(q.id, f.id, "serves");
    map.link(q.id, d.id, "uses");
    const { posted } = map.approve(repo);
    map.addItem(repo, { kind: "flow", title: "A draft flow", why: "Not approved yet" });

    const r = await exportMapDocs(store, repo);
    if (r.status !== "exported") throw new Error("expected an export");
    expect(r.quest).toMatchObject({ title: "Update the project docs from the map", status: "trial", branch: `quest/${r.quest.id}`, report: expect.stringMatching(/no agent run/) });
    const plan = show(`quest/${r.quest.id}`, "docs/plan.md");
    expect(plan).toMatch(/^# Plan\n\n- \[x\] 0\. Docs\n\n## Learnings\n- keep me\n\n<!-- project-map:start/); // his text kept
    expect(plan).toContain(`### F${f.id} Split a "bill": to do`);
    expect(plan).toContain(`- [~] Q${q.id} Tip maths (quest #${posted[0].id}): Needed first`);
    expect(plan).toContain(`F${f.id}(["F${f.id} Split a #quot;bill#quot; · to do"])`); // Mermaid-safe label
    expect(plan).toContain(`F${f.id} --> Q${q.id}`);
    expect(plan).not.toContain("A draft flow");
    expect(show(`quest/${r.quest.id}`, "docs/usecase.md")).toContain("How we'll know it works: $100, 10%, 3 → 36.67/36.67/36.66");
    expect(show(`quest/${r.quest.id}`, "docs/architecture.md")).toContain(`- **D${d.id} Whole cents.** No float errors`);
    expect(show("main", "docs/plan.md")).not.toContain("project-map"); // never written straight to main
    expect(map.messages(repo).at(-1)!.text).toMatch(new RegExp(`quest #${r.quest.id} \\(branch quest/${r.quest.id}\\)`));

    // Nothing changed: no new quest, no new commit.
    expect(await exportMapDocs(store, repo)).toEqual({ status: "unchanged" });
    // A change (the quest merged) lands on the same open export quest.
    for (const s of ["war_room", "awaiting_seal", "trial", "completed"] as const) store.updateQuest(posted[0].id, { status: s });
    const again = await exportMapDocs(store, repo);
    expect(again).toMatchObject({ status: "exported", reused: true, quest: { id: r.quest.id } });
    expect(show(`quest/${r.quest.id}`, "docs/plan.md")).toContain(`- [x] Q${q.id} Tip maths`);
    expect(store.listQuests().filter((x) => x.title === "Update the project docs from the map")).toHaveLength(1);
  }, 60_000); // ~15 real git commands: over Vitest's 5 s default when the whole suite runs at once (seen once)

  it("a merged export quest isn't reused: the next export opens a new one", async () => {
    const f = map.addItem(repo, { kind: "flow", title: "F", why: "w", acceptance: "a" });
    const q = map.addItem(repo, { kind: "quest", title: "Q", why: "w" });
    map.link(q.id, f.id, "serves");
    map.approve(repo);
    const first = await exportMapDocs(store, repo);
    if (first.status !== "exported") throw new Error("expected an export");
    store.updateQuest(first.quest.id, { status: "completed" }); // Vikash merged it (the git side isn't needed here)
    map.updateItem(f.id, { why: "sharper" });
    map.approve(repo);
    const second = await exportMapDocs(store, repo);
    expect(second).toMatchObject({ status: "exported", reused: false });
  }, 60_000);
});
