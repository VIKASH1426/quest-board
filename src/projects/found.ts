// Founding a new project: make the folder, git init, write a starter .gitignore + docs, first commit.
// This is plain code on purpose (no agent): the steps never need judgement, so code is repeatable,
// testable, free, and needs no broad Bash(git ...) permission. Writing the real docs is a quest for the scribe.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { simpleGit } from "simple-git";
import { maskSecrets } from "../store/mask";
import { RuleError } from "../store/store";

/** Where new projects go. Only here, never anywhere else. Tests override it. */
export const projectsRoot = () => process.env.QUEST_PROJECTS_ROOT || path.join(homedir(), "Projects");

/**
 * 3-50 chars: lowercase letters, digits and dashes, not starting or ending with a dash.
 * This rules out "..", slashes, drive letters and dot-folders like ".quest-worktrees".
 */
export const PROJECT_NAME = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

/** Vikash's three answers (the same questions as his NEW-PROJECT skill). */
export interface Charter {
  what: string;
  who: string;
  done: string;
}

export function validateProjectName(name: string): void {
  if (!PROJECT_NAME.test(name)) {
    throw new RuleError("Project name: 3-50 lowercase letters, numbers or dashes, not starting or ending with a dash (e.g. recipe-box).");
  }
}

export function projectPath(name: string): string {
  validateProjectName(name);
  return path.join(/*turbopackIgnore: true*/ projectsRoot(), name);
}

const today = () => new Date().toISOString().slice(0, 10);

/** The starter files. The scribe replaces the TODOs in the first quest. */
export function starterFiles(name: string, c: Charter): Record<string, string> {
  const what = maskSecrets(c.what.trim());
  const who = maskSecrets(c.who.trim());
  const done = maskSecrets(c.done.trim());
  return {
    ".gitignore": ["node_modules/", "dist/", "build/", ".next/", "coverage/", "", "# Secrets never go in git", ".env", ".env.*", "!.env.example", ""].join("\n"),
    "README.md": `# ${name}\n\n${what}\n\nFounded on the Quest Board on ${today()}. See \`docs/\` for the use case, plan, architecture and stack.\n`,
    "docs/usecase.md": `# Use case\n\n## What it does\n${what}\n\n## Who it's for\n${who}\n\n## What "done" looks like\n${done}\n`,
    "docs/plan.md": `# Plan\n\nLegend: [x] done · [~] in progress · [ ] todo\n\n- [~] **0. Write the project docs** (first Quest Board quest): use case, stack, architecture, plan.\n\n## Learnings\n`,
    "docs/architecture.md": `# Architecture\n\nTODO: a simple text diagram of how the parts connect.\n\n## Decisions\n- **${today()} · Founded by Quest Board.** Folder, git and doc skeleton created by code; the docs are written in the first quest.\n`,
    "docs/stack.md": `# Stack\n\nTODO: every tool, library and service, with its exact version and why. Free tools only.\n`,
  };
}

/**
 * Create the project folder and its first commit. Refuses an existing folder (never reuses one).
 * If anything fails after the folder was made, the folder is removed again, and only that folder.
 */
export async function foundProject(name: string, charter: Charter): Promise<{ path: string; commit: string }> {
  for (const [k, v] of Object.entries(charter)) {
    if (!v?.trim()) throw new RuleError(`Answer "${k}" first.`);
    if (v.length > 5000) throw new RuleError(`Answer "${k}" is too long (5000 characters max).`);
  }
  const dir = projectPath(name);
  if (existsSync(/*turbopackIgnore: true*/ dir)) throw new RuleError(`A folder named "${name}" already exists in ${projectsRoot()}. Pick another name.`);

  mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(starterFiles(name, charter))) {
      const file = path.join(/*turbopackIgnore: true*/ dir, rel);
      mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
      writeFileSync(/*turbopackIgnore: true*/ file, text);
    }
    const git = simpleGit(dir);
    await git.raw(["init", "-q", "-b", "main"]);
    await git.add(["-A"]);
    // Same identity as quest commits, so Vikash's git config isn't needed.
    await git.raw(["-c", "user.name=Quest Board", "-c", "user.email=quest-board@localhost", "commit", "-q", "-m", "Add project docs"]);
    const commit = (await git.revparse(["--short", "HEAD"])).trim();
    return { path: dir, commit };
  } catch (e) {
    rmSync(/*turbopackIgnore: true*/ dir, { recursive: true, force: true });
    throw e;
  }
}
