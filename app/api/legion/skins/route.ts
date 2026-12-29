import { NextResponse } from "next/server";
import { listSkins } from "@/src/presence/skin-files";

export const dynamic = "force-dynamic";

/** Skins Vikash can choose: the built-in silhouettes plus every folder in public/skins/ with a skin.json. */
export function GET() {
  return NextResponse.json({ skins: [{ id: "default", name: "Default Legion (built in)" }, ...listSkins()] });
}
