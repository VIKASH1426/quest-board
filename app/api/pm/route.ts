import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, store } from "@/lib/server";
import { normalizeRepoPath } from "@/src/config";
import { type ChatEvent, chatStatus, pmTurn } from "@/src/pm/chat";
import { ProjectMap } from "@/src/store/map";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

/** The PM room's data: chat messages (after an id, for polling), chat status, the map and what approving would do. */
export function GET(req: Request) {
  return handle(() => {
    const url = new URL(req.url);
    const map = new ProjectMap(store());
    const project = map.project(url.searchParams.get("repo") ?? "");
    const after = Number(url.searchParams.get("after")) || 0;
    const founded = store().listProjects().find((p) => normalizeRepoPath(p.path) === normalizeRepoPath(project));
    return {
      project, name: founded?.name ?? path.basename(project),
      messages: map.messages(project, after), status: chatStatus(map, project),
      map: map.view(project), summary: map.summary(project),
    };
  });
}

const Turn = z.object({ repo: z.string().min(3), message: z.string().min(1).max(8000) });

/**
 * One PM reply, streamed as NDJSON (one JSON event per line): delta / activity / map / done / error.
 * If the browser goes away mid-reply, the run still finishes and the reply is saved; the page shows it on reload.
 */
export async function POST(req: Request) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "The request body isn't valid JSON." }, { status: 400 }); }
  const parsed = Turn.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Send { repo, message } with a message of 1-8000 characters." }, { status: 400 });

  const enc = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: ChatEvent) => {
        if (!open) return;
        try { controller.enqueue(enc.encode(JSON.stringify(e) + "\n")); } catch { open = false; }
      };
      pmTurn(store(), parsed.data.repo, parsed.data.message, send)
        .catch((err: unknown) => {
          if (!(err instanceof RuleError)) console.error(err);
          send({ t: "error", error: err instanceof RuleError ? err.message : "The PM chat failed on the server. Check the terminal running the UI." });
        })
        .finally(() => { if (open) { open = false; controller.close(); } });
    },
    cancel() { open = false; },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
