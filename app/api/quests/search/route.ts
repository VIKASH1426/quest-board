import { z } from "zod";
import { handle, store } from "@/lib/server";
import { RuleError } from "@/src/store/store";
import { DIFFICULTIES, STATUSES } from "@/src/store/types";

export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(STATUSES).optional(),
  difficulty: z.enum([...DIFFICULTIES, "unranked"]).optional(),
  repo: z.string().max(500).optional(),
});

/** Search all quests (step 17.4): `?q=&status=&difficulty=&repo=`. Empty params are ignored. Newest first, max 100. */
export function GET(req: Request) {
  return handle(() => {
    const params = Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ""));
    const parsed = Query.safeParse(params);
    if (!parsed.success) throw new RuleError(parsed.error.issues[0]?.message ?? "Bad search.");
    const s = store();
    const spent = s.spentByQuest();
    return s.searchQuests({ ...parsed.data, limit: 100 }).map((q) => ({ ...q, spent: spent.get(q.id) ?? 0 }));
  });
}
