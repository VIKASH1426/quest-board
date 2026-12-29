import { z } from "zod";
import { handle, store } from "@/lib/server";
import { LOST_PREFIX } from "@/src/runner/constants";
import { readState } from "@/src/runner/state";
import { questBudget } from "@/src/store/budget";
import { RuleError } from "@/src/store/store";
import { DIFFICULTIES } from "@/src/store/types";

export const dynamic = "force-dynamic"; // always read fresh data

/**
 * Quests plus a `lost` flag ("Lost in the dungeon"): the runner reported no activity,
 * or the quest is "on quest" but the runner's heartbeat has stopped.
 */
export function GET() {
  return handle(() => {
    const s = store();
    const last = s.lastEvents();
    const spent = s.spentByQuest();
    const st = readState();
    const runnerOnline = !!st.heartbeat && Date.now() - Date.parse(st.heartbeat) < 15_000;
    return s.listQuests({ limit: 200 }).map((q) => {
      const working = q.status === "war_room" || q.status === "on_quest";
      const lost = working && (
        (last.get(q.id)?.summary.startsWith(LOST_PREFIX) ?? false) ||
        (q.status === "on_quest" && !runnerOnline)
      );
      return { ...q, lost, spent: spent.get(q.id) ?? 0, budget: questBudget(q.difficulty, q.budget_extra_usd) };
    });
  });
}

const NewQuest = z.object({
  title: z.string().trim().min(1, "Give the quest a title.").max(200),
  description: z.string().max(20_000).optional(),
  repo_path: z.string().min(3, "Pick a repo."),
  priority: z.number().int().min(1).max(5).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  needs_browser: z.boolean().optional(),
});

export function POST(req: Request) {
  return handle(async () => {
    const parsed = NewQuest.safeParse(await req.json());
    if (!parsed.success) throw new RuleError(parsed.error.issues[0]?.message ?? "Invalid quest.");
    return store().createQuest(parsed.data, "vikash");
  });
}
