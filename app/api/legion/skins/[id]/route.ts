import { NextResponse } from "next/server";
import { validateSkin } from "@/src/presence/skin-files";
import { SKIN_ID } from "@/src/presence/skins";

export const dynamic = "force-dynamic";

/** "Validate skin": the usable manifest (bad images dropped) and every problem, in plain language. Reads only public/skins/<id>/. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const report = validateSkin(id);
  return NextResponse.json(report, { status: SKIN_ID.test(id) ? 200 : 400 });
}
