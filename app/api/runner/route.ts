import { NextResponse } from "next/server";
import { store } from "@/lib/server";
import { readState, writeState } from "@/src/runner/state";
import { dailyBudget, localDayStart } from "@/src/store/budget";

export const dynamic = "force-dynamic";

const ONLINE_WINDOW_MS = 15_000; // heartbeat is written every 3s

/** Runner status for the UI: online?, current quest, pause, today's est. spend, last-seen plan usage. */
export function GET() {
  const st = readState();
  const online = !!st.heartbeat && Date.now() - Date.parse(st.heartbeat) < ONLINE_WINDOW_MS;
  const today = { spent: store().spentSince(localDayStart()), limit: dailyBudget() };
  return NextResponse.json({ online, running: online ? st.running : [], paused: st.paused, today, planUsage: st.planUsage });
}

/** "Resume now": the runner sees this on its next tick and unpauses the queue. */
export function POST() {
  writeState({ resumeRequested: true });
  return NextResponse.json({ ok: true });
}
