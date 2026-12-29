import { handle, store } from "@/lib/server";
import { questDiff } from "@/src/runner/worktree";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

/** The quest branch's changes against its base, per file and masked (step 14.1). Read-only. */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad quest id.");
    const q = store().getQuest(id);
    if (!store().isRepoAllowed(q.repo_path)) throw new RuleError("This quest's repo is no longer on the allowlist.");
    return questDiff(q.repo_path, id);
  });
}
