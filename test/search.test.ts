// Step 17.4: search and filter old quests.
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
let s: QuestStore;
beforeEach(() => {
  s = new QuestStore(openDb(":memory:"));
  s.createQuest({ title: "Fix the typo in strings.ts", repo_path: SANDBOX_REPO, difficulty: "bronze" });
  s.createQuest({ title: "Add median", description: "statistics helper, 100% covered", repo_path: SANDBOX_REPO, difficulty: "silver" });
  const c = s.createQuest({ title: "Refactor math", repo_path: SANDBOX_REPO });
  s.db.prepare("UPDATE quests SET status = 'completed', report = 'QUEST REPORT … tests: PASS (12)' WHERE id = ?").run(c.id);
});
const ids = (qs: { id: number }[]) => qs.map((q) => q.id);

describe("searchQuests (17.4)", () => {
  it("newest first; matches title, description and report, any case", () => {
    expect(ids(s.searchQuests())).toEqual([3, 2, 1]);
    expect(ids(s.searchQuests({ q: "TYPO" }))).toEqual([1]);
    expect(ids(s.searchQuests({ q: "statistics" }))).toEqual([2]);
    expect(ids(s.searchQuests({ q: "PASS (12)" }))).toEqual([3]);
  });

  it("'#2' finds by id; % and _ are literal, not wildcards", () => {
    expect(ids(s.searchQuests({ q: "#2" }))).toEqual([2]);
    expect(ids(s.searchQuests({ q: "100%" }))).toEqual([2]);
    expect(ids(s.searchQuests({ q: "%" }))).toEqual([2]);
    expect(ids(s.searchQuests({ q: "_" }))).toEqual([]);
  });

  it("filters by status, difficulty (incl. unranked) and repo (any spelling)", () => {
    expect(ids(s.searchQuests({ status: "completed" }))).toEqual([3]);
    expect(ids(s.searchQuests({ difficulty: "silver" }))).toEqual([2]);
    expect(ids(s.searchQuests({ difficulty: "unranked" }))).toEqual([3]);
    expect(ids(s.searchQuests({ repo: SANDBOX_REPO.toLowerCase().replaceAll("\\", "/") + "/" }))).toHaveLength(3);
    expect(ids(s.searchQuests({ repo: "C:\\elsewhere" }))).toEqual([]);
    expect(ids(s.searchQuests({ limit: 1 }))).toEqual([3]);
  });
});
