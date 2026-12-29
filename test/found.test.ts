// Founding a project, in a temp folder (never the real Projects folder).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { foundProject, projectPath } from "../src/projects/found";

const root = mkdtempSync(path.join(os.tmpdir(), "quest-found-test-"));
beforeAll(() => { process.env.QUEST_PROJECTS_ROOT = root; });

const charter = { what: "Stores recipes", who: "Me", done: "I can add and search recipes" };
const git = (cwd: string, ...a: string[]) => spawnSync("git", a, { cwd, encoding: "utf8" }).stdout.trim();

describe("foundProject", () => {
  it("creates a repo on main with exactly one commit and the starter files", async () => {
    const { path: dir, commit } = await foundProject("recipe-box", charter);
    expect(dir).toBe(path.join(root, "recipe-box"));
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "rev-list", "--count", "HEAD")).toBe("1");
    expect(git(dir, "rev-parse", "--short", "HEAD")).toBe(commit);
    expect(git(dir, "status", "--porcelain")).toBe(""); // everything committed
    expect(readFileSync(path.join(dir, ".gitignore"), "utf8")).toMatch(/^\.env$/m);
    expect(readFileSync(path.join(dir, "docs/usecase.md"), "utf8")).toContain("I can add and search recipes");
    for (const f of ["README.md", "docs/plan.md", "docs/architecture.md", "docs/stack.md"]) expect(existsSync(path.join(dir, f))).toBe(true);
  });

  it("refuses names that could point outside the projects folder", () => {
    for (const bad of ["..", "../evil", "a/b", "C:\\x", ".quest-worktrees", "UPPER", "-dash", "ab", "has space"]) {
      expect(() => projectPath(bad), bad).toThrow(/Project name/);
    }
  });

  it("refuses an existing folder and leaves it alone", async () => {
    mkdirSync(path.join(root, "taken"));
    await expect(foundProject("taken", charter)).rejects.toThrow(/already exists/);
    expect(existsSync(path.join(root, "taken", ".git"))).toBe(false);
  });

  it("needs all three answers", async () => {
    await expect(foundProject("no-answers", { ...charter, done: " " })).rejects.toThrow(/Answer "done"/);
    expect(existsSync(path.join(root, "no-answers"))).toBe(false);
  });

  it("masks anything token-like in the answers", async () => {
    const { path: dir } = await foundProject("masked", { ...charter, what: "uses key ghp_abcdefghijklmnopqrstuvwxyz0123456789" });
    expect(readFileSync(path.join(dir, "docs/usecase.md"), "utf8")).not.toContain("ghp_abc");
  });
});
