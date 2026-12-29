import { z } from "zod";
import { handle, store } from "@/lib/server";
import { manualMoveAction, mergeAction, requestChangesAction, setPriorityAction } from "@/src/actions";
import { RuleError } from "@/src/store/store";
import { STATUSES } from "@/src/store/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const questId = async (ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad quest id.");
  return id;
};

/** Quest + approvals + quest log. `?after=<eventId>` returns only newer events (cheap polling). */
export function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const id = await questId(ctx);
    const after = Number(new URL(req.url).searchParams.get("after") ?? 0) || 0;
    const s = store();
    const quest = s.getQuest(id);
    // Sub-quest links (16.4): the parent (if any) and this quest's sub-quests, as id/title/status only.
    const brief = (q: { id: number; title: string; status: string }) => ({ id: q.id, title: q.title, status: q.status });
    const parent = quest.parent_id ? brief(s.getQuest(quest.parent_id)) : null;
    const children = s.listQuests({ parent_id: id }).map(brief);
    return { quest, approvals: s.listApprovals(id), events: s.listEvents(id, after), budget: s.budgetInfo(id), parent, children };
  });
}

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("raise_budget") }), // 13.1
  z.object({ action: z.literal("merge") }), // 14.2
  z.object({ action: z.literal("request_changes"), comment: z.string() }), // 14.3
]);

/** Vikash's buttons on the quest page. The rules live in QuestStore and src/actions.ts. */
export function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const id = await questId(ctx);
    const body = Action.safeParse(await req.json());
    if (!body.success) throw new RuleError('Send { "action": … } with a known action.');
    const s = store();
    switch (body.data.action) {
      case "raise_budget": return s.raiseBudget(id, "vikash");
      case "merge": return mergeAction(s, id);
      case "request_changes": return requestChangesAction(s, id, body.data.comment);
    }
  });
}

const Patch = z.union([z.object({ status: z.enum(STATUSES) }), z.object({ priority: z.number().int() })]);

/** Vikash's manual moves (see MANUAL_MOVES) or a new priority (17.1). The store still checks every rule. */
export function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const id = await questId(ctx);
    const parsed = Patch.safeParse(await req.json());
    if (!parsed.success) throw new RuleError("Send { status } with a valid status, or { priority: 1-5 }.");
    if ("priority" in parsed.data) return setPriorityAction(store(), id, parsed.data.priority);
    return manualMoveAction(store(), id, parsed.data.status); // rules + cleanup (14.4) in src/actions.ts
  });
}
