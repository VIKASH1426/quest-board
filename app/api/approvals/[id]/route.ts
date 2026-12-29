import { z } from "zod";
import { handle, store } from "@/lib/server";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

const Decision = z.object({
  approved: z.boolean(),
  reason: z.string().max(5_000).optional(),
  editedPlan: z.string().max(50_000).optional(),
});

/** Seal (approve) or tear (deny) a pending request. The quest moves on; the runner picks it up. */
export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad approval id.");
    const parsed = Decision.safeParse(await req.json());
    if (!parsed.success) throw new RuleError("Send { approved, reason?, editedPlan? }.");
    const { approved, reason, editedPlan } = parsed.data;
    if (!approved && !reason?.trim()) throw new RuleError("Say why you're denying it, so the brain can adapt.");
    return store().sealDecision(id, approved, reason, editedPlan);
  });
}
