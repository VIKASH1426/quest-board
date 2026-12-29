// Projects as a second allowlist source: only sealed ones count, and sealing posts the first quest.
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { QuestStore, RuleError } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;
const NEW = path.join(path.dirname(SANDBOX_REPO), "recipe-box");
let store: QuestStore;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); });

const add = () => store.addProject({ name: "recipe-box", path: NEW, what: "Stores recipes", who: "Me", done: "Add and search", commit_sha: "abc1234" });

describe("projects", () => {
  it("an unsealed project is not allowed: no quests, not offered in the wizard", () => {
    add();
    expect(store.isRepoAllowed(NEW)).toBe(false);
    expect(store.allowedRepos()).toEqual([SANDBOX_REPO]);
    expect(() => store.createQuest({ title: "x", repo_path: NEW })).toThrow(RuleError);
  });

  it("sealing allows it (any path spelling) and posts the first quest on the Notice Board", () => {
    const p = add();
    const { project, quest } = store.sealProject(p.id);
    if (!quest) throw new Error("expected a first quest");
    expect(project).toMatchObject({ status: "sealed", first_quest_id: quest.id });
    expect(store.isRepoAllowed(NEW.toLowerCase().replaceAll("\\", "/") + "/")).toBe(true);
    expect(store.allowedRepos()).toEqual([SANDBOX_REPO, NEW]);
    expect(quest).toMatchObject({ status: "notice_board", repo_path: NEW, title: "Write the project docs for recipe-box" });
    expect(quest.description).toContain("Who it's for: Me");
    expect(quest.description).toContain("scribe");
  });

  it("'discuss it first': sealing posts no quest; the answers open the PM chat", () => {
    const p = store.addProject({ name: "recipe-box", path: NEW, what: "Stores recipes", who: "Me", done: "Add and search", commit_sha: "abc1234", discuss_first: true });
    const { project, quest } = store.sealProject(p.id);
    expect(quest).toBeNull();
    expect(project).toMatchObject({ status: "sealed", first_quest_id: null, discuss_first: 1 });
    expect(store.listQuests()).toHaveLength(0);
    const note = store.db.prepare("SELECT * FROM pm_messages").get() as { project: string; role: string; text: string };
    expect(note).toMatchObject({ project: NEW, role: "note", text: expect.stringContaining("What it does: Stores recipes") });
  });

  it("can't be sealed twice", () => {
    const p = add();
    store.sealProject(p.id);
    expect(() => store.sealProject(p.id)).toThrow(/already sealed/);
  });

  it("the .env allowlist still works on its own", () => {
    expect(store.isRepoAllowed(SANDBOX_REPO)).toBe(true);
    expect(store.isRepoAllowed(path.join(path.dirname(SANDBOX_REPO), "something-else"))).toBe(false);
  });

  it("databases migrate to schema version 2 or later, which has the projects table", () => {
    const db = openDb(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBeGreaterThanOrEqual(2);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'projects'").get()).toBeTruthy();
  });
});
