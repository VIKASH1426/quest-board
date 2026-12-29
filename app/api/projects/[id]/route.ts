import { z } from "zod";
import { handle, store } from "@/lib/server";
import { removeProjectAction } from "@/src/actions";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

/**
 * Seal a founded project: it joins the allowlist and its first quest goes on the Notice Board.
 * UI-only on purpose: the MCP server has no project tools, so the brain can't allow itself new repos.
 */
export function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad project id.");
    return store().sealProject(id, "vikash");
  });
}

const Remove = z.object({ deleteFolder: z.boolean(), confirmName: z.string().optional() });

/**
 * Remove a founded project (step 14.5): it leaves the allowlist. Refused while it has active quests.
 * Deleting its folder needs deleteFolder plus the project's name typed exactly (checked again here, not just in the UI).
 */
export function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad project id.");
    const body = Remove.safeParse(await req.json());
    if (!body.success) throw new RuleError('Send { "deleteFolder": true|false, "confirmName"?: "<name>" }.');
    return removeProjectAction(store(), id, body.data);
  });
}
