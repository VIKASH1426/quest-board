// Vikash's actions from the quest page that touch git as well as the quest store (step 14).
// The store holds the quest rules; this layer adds the git side and the "runner isn't busy with it" guard.
// The API routes are thin wrappers over these, so the rules can be tested without Next.js.
import { existsSync, rmSync } from "node:fs";
import { normalizeRepoPath } from "./config";
import { projectPath } from "./projects/found";
import { readState } from "./runner/state";
import { branchFor, cleanupQuest, mergeQuest } from "./runner/worktree";
import { type QuestStore, RuleError } from "./store/store";
import { MANUAL_MOVES } from "./store/transitions";
import type { Quest, Status } from "./store/types";

/** The runner commits after a run ends, so never touch a quest's git state while it's working on it. */
export function assertRunnerNotOn(questId: number) {
  if (readState().running.some((r) => r.questId === questId)) {
    throw new RuleError("The runner is working on this quest right now. Wait for the run to end.");
  }
}

/** Queue order (17.1): 1 = first. Only while the quest is still queued; the store checks the 1-5 range. */
export const QUEUED: Status[] = ["notice_board", "war_room", "ready"];
export function setPriorityAction(s: QuestStore, id: number, priority: number): Quest {
  const q = s.getQuest(id);
  if (!QUEUED.includes(q.status)) throw new RuleError("Priority only matters while a quest is waiting in the queue.");
  if (priority === q.priority) return q;
  const updated = s.updateQuest(id, { priority }, "vikash");
  s.addEvent(id, { agent: "vikash", type: "status_change", summary: `Priority ${q.priority} → ${priority}` });
  return updated;
}

/** Request changes (14.3): back to Ready with Vikash's comment; the runner resumes the same session. */
export function requestChangesAction(s: QuestStore, id: number, comment: string): Quest {
  assertRunnerNotOn(id);
  return s.requestChanges(id, comment, "vikash");
}

/** Merge button (14.2): merge quest/<id> into the base branch of Vikash's copy, then mark it Completed. */
export async function mergeAction(s: QuestStore, id: number): Promise<Quest> {
  const q = s.getQuest(id);
  if (q.status !== "trial" || !q.report) throw new RuleError("Only a quest that passed the Trial can be merged.");
  if (!s.isRepoAllowed(q.repo_path)) throw new RuleError("This quest's repo is no longer on the allowlist.");
  assertRunnerNotOn(id);
  const r = await mergeQuest(q.repo_path, id, `Merge quest #${id}: ${q.title}`);
  s.addEvent(id, { agent: "vikash", type: "result", summary: `Merged ${branchFor(id)} into ${r.base} (merge commit ${r.commit}).` });
  s.updateQuest(id, { status: "completed" }, "vikash");
  return cleanup(s, id, "merged");
}

/**
 * Vikash's manual moves (MANUAL_MOVES), with cleanup (14.4): Abandon (→ fallen) removes the worktree and
 * deletes the branch; Mark merged (→ completed) removes the worktree and deletes the branch only if git agrees it's merged.
 */
export function manualMoveAction(s: QuestStore, id: number, to: Status): Quest {
  const q = s.getQuest(id);
  if (!MANUAL_MOVES[q.status].includes(to)) throw new RuleError(`You can't move a quest from "${q.status}" to "${to}" by hand.`);
  if (q.status === "awaiting_seal" && s.listApprovals(id).some((a) => a.status === "pending")) {
    throw new RuleError("This quest has a pending request. Seal or deny it on the quest page.");
  }
  if (to === "fallen" || to === "completed") assertRunnerNotOn(id); // a planning run may be using the worktree
  s.updateQuest(id, { status: to }, "vikash");
  if (to === "fallen") return cleanup(s, id, "rejected");
  if (to === "completed") return cleanup(s, id, "merged");
  return s.getQuest(id);
}

/**
 * Remove a founded project (14.5). With deleteFolder, also deletes its folder, but only when Vikash typed the
 * project's name, and only the exact folder Quest Board created (<projects root>/<name>). Worktrees go first.
 */
export function removeProjectAction(s: QuestStore, id: number, opts: { deleteFolder: boolean; confirmName?: string }) {
  const p = s.getProject(id);
  if (opts.deleteFolder) {
    if (opts.confirmName !== p.name) throw new RuleError(`To delete the folder too, type the project's name ("${p.name}") exactly.`);
    if (normalizeRepoPath(projectPath(p.name)) !== normalizeRepoPath(p.path)) {
      throw new RuleError(`Refusing to delete ${p.path}: it isn't the folder Quest Board created (${projectPath(p.name)}).`);
    }
  }
  const quests = s.questsForRepo(p.path);
  quests.forEach((q) => assertRunnerNotOn(q.id));
  s.removeProject(id); // throws while any quest is active, before anything is deleted
  if (!opts.deleteFolder) return { removed: p.name, folderDeleted: false, path: p.path };

  for (const q of quests) if (q.worktree_path || q.branch) {
    s.addEvent(q.id, { agent: "vikash", type: "status_change", summary: `Project "${p.name}" removed. ${cleanupQuest(p.path, q.id, "rejected")}` });
    s.updateQuest(q.id, { worktree_path: null }, "vikash");
  }
  // Node's rm handles Windows read-only files (git objects) by retrying after a chmod.
  rmSync(/*turbopackIgnore: true*/ p.path, { recursive: true, force: true, maxRetries: 3 });
  return { removed: p.name, folderDeleted: !existsSync(/*turbopackIgnore: true*/ p.path), path: p.path };
}

function cleanup(s: QuestStore, id: number, mode: "rejected" | "merged"): Quest {
  const q = s.getQuest(id);
  if (!q.branch && !q.worktree_path) return q; // the runner never worked on it
  s.addEvent(id, { agent: "runner", type: "status_change", summary: cleanupQuest(q.repo_path, id, mode) });
  return s.updateQuest(id, { worktree_path: null }, "runner");
}
