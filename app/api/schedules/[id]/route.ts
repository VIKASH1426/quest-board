import { z } from "zod";
import { handle, store } from "@/lib/server";
import { Schedules } from "@/src/store/schedules";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const scheduleId = async (ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id < 1) throw new RuleError("Bad schedule id.");
  return id;
};

/** Pause or resume a schedule. */
export function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const id = await scheduleId(ctx);
    const body = z.object({ enabled: z.boolean() }).safeParse(await req.json());
    if (!body.success) throw new RuleError("Send { enabled: true|false }.");
    return new Schedules(store()).setEnabled(id, body.data.enabled);
  });
}

/** Delete a schedule. Quests it already posted stay. */
export function DELETE(_req: Request, ctx: Ctx) {
  return handle(async () => {
    new Schedules(store()).remove(await scheduleId(ctx));
    return { ok: true };
  });
}
