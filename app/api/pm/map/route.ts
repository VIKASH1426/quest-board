import { z } from "zod";
import { handle, store } from "@/lib/server";
import { exportMapDocs } from "@/src/pm/export";
import { ProjectMap } from "@/src/store/map";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

const id = z.number().int().positive();
const Action = z.discriminatedUnion("action", [
  // Vikash's approval: drafts → approved, quest items → quests on the Notice Board. UI only (no MCP tool can).
  z.object({ action: z.literal("approve"), repo: z.string().min(3) }),
  z.object({ action: z.literal("autoCheck"), repo: z.string().min(3), on: z.boolean() }),
  // "Check now" on one flow, or the whole project (flowId null). The runner runs it.
  z.object({ action: z.literal("check"), repo: z.string().min(3), flowId: id.nullable() }),
  // Remove an item after Vikash confirmed. A posted quest stays on the board.
  z.object({ action: z.literal("remove"), repo: z.string().min(3), itemId: id }),
  // Start the conversation over: a new Claude session next time (the messages stay on the page).
  z.object({ action: z.literal("newConversation"), repo: z.string().min(3) }),
  // Write the approved map into the project's docs now (on a quest branch).
  z.object({ action: z.literal("export"), repo: z.string().min(3) }),
]);

/** Export the docs; a git problem becomes a note in the chat instead of failing the approval that already happened. */
async function exportOrNote(map: ProjectMap, project: string): Promise<{ questId: number } | null> {
  try {
    const r = await exportMapDocs(map.store, project);
    return r.status === "exported" ? { questId: r.quest.id } : null;
  } catch (e) {
    console.error(e);
    map.addMessage(project, "note", `Couldn't write the map into the project's docs: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
    return null;
  }
}

/** Vikash's actions on the map page. */
export function POST(req: Request) {
  return handle(async () => {
    const parsed = Action.safeParse(await req.json());
    if (!parsed.success) throw new RuleError("Unknown map action.");
    const a = parsed.data;
    const map = new ProjectMap(store());
    const project = map.project(a.repo);
    switch (a.action) {
      case "approve": {
        const { posted, summary } = map.approve(project);
        // A set moment (21.8): the readable version goes to the project's docs, on a quest branch for his merge.
        const exported = await exportOrNote(map, project);
        return { posted: posted.map((q) => ({ id: q.id, title: q.title })), summary, exported };
      }
      case "export":
        return { exported: await exportOrNote(map, project) };
      case "autoCheck":
        map.setAutoCheck(project, a.on);
        return { autoCheck: a.on };
      case "check":
        return map.queueCheck(project, a.flowId, "manual");
      case "remove": {
        if (map.item(a.itemId).project !== project) throw new RuleError("That item isn't on this project's map.");
        return { note: map.removeItem(a.itemId, true).note };
      }
      case "newConversation":
        map.clearSession(project);
        map.addMessage(project, "note", "Vikash started a new conversation. The map stays as it is.");
        return { ok: true };
    }
  });
}
