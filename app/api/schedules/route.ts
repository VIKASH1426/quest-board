import { z } from "zod";
import { handle, store } from "@/lib/server";
import { Schedules } from "@/src/store/schedules";
import { RuleError } from "@/src/store/store";
import { DIFFICULTIES } from "@/src/store/types";

export const dynamic = "force-dynamic";

/** Scheduled quests (step 17.2). UI-only: there's no MCP tool for schedules. */
export function GET() {
  return handle(() => new Schedules(store()).list());
}

const NewSchedule = z.object({
  title: z.string().trim().min(1, "Give the scheduled quest a title.").max(200),
  description: z.string().max(20_000).optional(),
  repo_path: z.string().min(3, "Pick a repo."),
  difficulty: z.enum(DIFFICULTIES).optional(),
  every: z.enum(["daily", "weekly"]),
  weekday: z.number().int().min(0).max(6).optional(),
  hour: z.number().int().min(0).max(23),
});

export function POST(req: Request) {
  return handle(async () => {
    const parsed = NewSchedule.safeParse(await req.json());
    if (!parsed.success) throw new RuleError(parsed.error.issues[0]?.message ?? "Invalid schedule.");
    return new Schedules(store()).add(parsed.data);
  });
}
