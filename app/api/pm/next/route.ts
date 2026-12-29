import path from "node:path";
import { handle, store } from "@/lib/server";
import { ProjectMap } from "@/src/store/map";

export const dynamic = "force-dynamic";

/**
 * The board's "next by the map" line (step 21.6): per project, the quest the approved map says to do next
 * (on the Notice Board, everything it depends on merged), with a one-line why. A suggestion only: nothing moves.
 */
export function GET() {
  return handle(() => new ProjectMap(store()).suggestions().map((s) => ({ ...s, name: path.basename(s.project) })));
}
