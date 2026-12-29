// Step 14.5: removing a founded project, with the folder deleted only on an explicit, typed confirm.
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { removeProjectAction } from "../src/actions";
import { foundProject } from "../src/projects/found";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const tmp = mkdtempSync(path.join(os.tmpdir(), "quest-remove-test-"));
let n = 0;
beforeAll(() => {
  process.env.QUEST_PROJECTS_ROOT = path.join(tmp, "projects");
  process.env.QUEST_STATE_FILE = path.join(tmp, "runner-state.json");
  process.env.QUEST_WORKTREE_ROOT = path.join(tmp, "worktrees");
});

let s: QuestStore;
beforeEach(() => { s = new QuestStore(openDb(":memory:")); });

async function sealedProject() {
  const name = `demo-${++n}`;
  const charter = { what: "A demo", who: "Me", done: "It works" };
  const { path: dir, commit } = await foundProject(name, charter);
  const p = s.addProject({ name, path: dir, ...charter, commit_sha: commit });
  const quest = s.sealProject(p.id).quest!; // not "discuss first", so there's always a first quest
  return { p, dir, quest };
}

describe("remove a founded project", () => {
  it("refuses while a quest is still active", async () => {
    const { p } = await sealedProject();
    expect(() => removeProjectAction(s, p.id, { deleteFolder: false })).toThrow(/still has active quests \(#1\)/);
  });

  it("removes it from the allowlist and keeps the folder by default", async () => {
    const { p, dir, quest } = await sealedProject();
    s.updateQuest(quest.id, { status: "fallen" });
    expect(s.isRepoAllowed(dir)).toBe(true);
    expect(removeProjectAction(s, p.id, { deleteFolder: false })).toMatchObject({ folderDeleted: false });
    expect(s.isRepoAllowed(dir)).toBe(false);
    expect(s.listProjects()).toEqual([]);
    expect(existsSync(dir)).toBe(true);
    expect(s.getQuest(quest.id).status).toBe("fallen"); // history stays
  });

  it("deletes the folder only when the name is typed exactly", async () => {
    const { p, dir, quest } = await sealedProject();
    s.updateQuest(quest.id, { status: "fallen" });
    expect(() => removeProjectAction(s, p.id, { deleteFolder: true, confirmName: "nope" })).toThrow(/type the project's name/);
    expect(s.listProjects()).toHaveLength(1); // nothing happened
    expect(removeProjectAction(s, p.id, { deleteFolder: true, confirmName: p.name })).toMatchObject({ folderDeleted: true });
    expect(existsSync(dir)).toBe(false); // including .git's read-only files
  });

  it("never deletes a folder outside the projects root", async () => {
    const { p, quest } = await sealedProject();
    s.updateQuest(quest.id, { status: "fallen" });
    s.db.prepare("UPDATE projects SET path = ? WHERE id = ?").run(tmp, p.id); // e.g. a tampered row
    expect(() => removeProjectAction(s, p.id, { deleteFolder: true, confirmName: p.name })).toThrow(/isn't the folder Quest Board created/);
    expect(existsSync(tmp)).toBe(true);
  });
});
