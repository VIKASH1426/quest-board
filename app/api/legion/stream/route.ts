import { store } from "@/lib/server";
import { readEventsAfter, readSnapshot, readWorld } from "@/src/presence/source";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TICK_MS = 1_000;
/** Send the world at least this often even when nothing changed, so the room's clock moves (settles finished agents). */
const WORLD_EVERY_TICKS = 3;

/**
 * Live presence for the Legion room as Server-Sent Events (a one-way HTTP response the browser reads
 * with EventSource). A full snapshot first, so a refresh restores the scene, then new events and world
 * changes, read from the database and runner state file once a second. Read-only.
 */
export function GET(req: Request) {
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => { if (timer) clearInterval(timer); timer = undefined; };

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try { controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { stop(); }
      };
      const s = store();
      const snap = readSnapshot(s);
      let lastId = snap.lastId;
      const worldKey = (w: ReturnType<typeof readWorld>) => JSON.stringify({ ...w, at: "" });
      let lastWorld = worldKey(snap.world);
      send("snapshot", snap);
      let ticks = 0;
      timer = setInterval(() => {
        try {
          const ev = readEventsAfter(s, lastId);
          lastId = ev.lastId;
          if (ev.events.length) send("events", ev.events);
          const w = readWorld(s);
          const key = worldKey(w);
          if (key !== lastWorld || ++ticks % WORLD_EVERY_TICKS === 0) {
            send("world", w);
            lastWorld = key;
          }
        } catch (e) {
          console.error(e);
          send("trouble", { message: "Couldn't read the quest log. Check the terminal running the UI." });
        }
      }, TICK_MS);
      req.signal.addEventListener("abort", () => {
        stop();
        try { controller.close(); } catch { /* already closed */ }
      });
    },
    cancel: stop,
  });

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform", // no-transform: proxies/compression must not buffer events
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
