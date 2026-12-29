"use client";
// The PM room (step 21.4): chat with the product manager on the left, the project map on the right.
// Replies stream in as NDJSON from POST /api/pm. Only browser-safe imports here (map-types has no server code).
import { useCallback, useEffect, useRef, useState } from "react";
import type { MapView, PmMessage } from "@/src/store/map-types";
import { MapPanel } from "./MapPanel";

export interface RoomData {
  project: string;
  name: string;
  messages: PmMessage[];
  status: { running: boolean; idleOverHour: boolean; lastActivity: string | null; hasSession: boolean; turnBudget: number };
  map: MapView;
  summary: { flows: number; quests: number; decisions: number; toPost: number; drafts: number; problems: string[] };
}

const POLL_MS = 3000;
const ROLE: Record<PmMessage["role"], string> = { vikash: "You", pm: "Product manager", flag: "Flag from the brain", check: "PM check", note: "Board" };

export function PmRoom({ repo }: { repo: string }) {
  const [data, setData] = useState<RoomData | null>(null);
  const [messages, setMessages] = useState<PmMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [activity, setActivity] = useState<string | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);

  /** Add messages, each id once (polls can overlap, and React dev mode runs effects twice). */
  const addMessages = useCallback((ms: PmMessage[]) => {
    const fresh = ms.filter((m) => m.id > lastId.current);
    if (!fresh.length) return;
    lastId.current = Math.max(...fresh.map((m) => m.id));
    // A saved message replaces its instant (negative id) copy.
    setMessages((prev) => [
      ...prev.filter((p) => !(p.id < 0 && fresh.some((f) => f.role === p.role && f.text === p.text))),
      ...fresh.filter((m) => !prev.some((p) => p.id === m.id)),
    ]);
  }, []);
  const sendingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/pm?repo=${encodeURIComponent(repo)}&after=${lastId.current}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) { setError(body.error); return; }
      setData(body);
      addMessages(body.messages);
    } catch { setError("Can't reach the Quest Board server. Is it still running?"); }
  }, [repo, addMessages]);

  useEffect(() => {
    void load();
    // While a reply streams, the stream itself shows it; polling then could show it twice.
    const t = setInterval(() => { if (!sendingRef.current) void load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => { logEnd.current?.scrollIntoView({ block: "end" }); }, [messages.length, streamText]);

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); sendingRef.current = true; setError(null); setStreamText(""); setActivity("reading your message");
    // Show Vikash's line at once; the saved copy (with its real id) replaces it on the next poll.
    setMessages((prev) => [...prev, { id: -Date.now(), project: repo, role: "vikash", text, cost_usd_est: null, created_at: new Date().toISOString() }]);
    setDraft("");
    try {
      const res = await fetch("/api/pm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ repo, message: text }) });
      if (!res.ok || !res.body) { setError((await res.json().catch(() => ({}))).error ?? "The message couldn't be sent."); return; }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const e = JSON.parse(line);
          if (e.t === "delta") setStreamText((s) => s + e.text);
          else if (e.t === "activity") setActivity(e.text);
          else if (e.t === "map") void load();
          else if (e.t === "error") setError(e.error);
        }
      }
    } catch {
      setError("The connection dropped. The PM still finishes its reply; it appears here in a moment.");
    } finally {
      // Load the saved messages first, then drop the streamed copy, so the reply never blinks out.
      await load();
      sendingRef.current = false;
      setSending(false); setActivity(null); setStreamText("");
    }
  }

  async function newConversation() {
    if (!confirm("Start a new conversation? The PM forgets the chat (it keeps the map). The messages stay on this page.")) return;
    await fetch("/api/pm/map", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "newConversation", repo }) });
    void load();
  }

  if (!data) return <p className="mt-6 text-dim">{error ?? "Opening the PM's room…"}</p>;
  const busy = sending || data.status.running;

  return (
    <div className="mt-3">
      <header>
        <h1 className="text-4xl text-parchment">{data.name}: the plan</h1>
        <p className="text-sm text-dim">
          Talk the idea through with the product manager. It drafts the map; you approve it, and only then are quests posted.
          <span className="ml-1 break-all font-mono text-xs">{data.project}</span>
        </p>
      </header>

      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <section aria-labelledby="chat-h" className="flex min-h-[32rem] flex-col rounded-lg border border-stone bg-hall/60">
          <div className="flex items-center justify-between gap-3 border-b border-stone px-4 py-2">
            <h2 id="chat-h" className="text-xl text-parchment">The conversation</h2>
            <button type="button" onClick={() => void newConversation()} disabled={busy} className="text-sm text-dim underline-offset-2 hover:text-mist hover:underline disabled:opacity-40">
              New conversation
            </button>
          </div>

          <div role="log" aria-label="Messages" className="flex-1 space-y-3 overflow-y-auto px-4 py-3" style={{ maxHeight: "60vh" }}>
            {messages.length === 0 && !sending && (
              <p className="text-dim">Start by telling the PM the idea in a sentence or two: what it does, and for whom. It will ask the rest.</p>
            )}
            {messages.map((m) => <Message key={m.id} m={m} />)}
            {sending && (
              <div aria-busy="true" className="max-w-[90%] rounded-md border border-stone bg-night/60 px-3 py-2">
                <p className="text-xs text-dim">Product manager</p>
                {streamText ? <p className="whitespace-pre-wrap">{streamText}</p> : <p className="text-dim">…</p>}
              </div>
            )}
            <div ref={logEnd} />
          </div>

          <div className="border-t border-stone px-4 py-3">
            <p role="status" aria-live="polite" className="min-h-5 text-sm text-candle">
              {busy ? `The PM is ${activity ?? "working on a reply"}…` : ""}
            </p>
            {error && <p role="alert" className="mb-2 rounded border border-wax/50 bg-wax/15 px-3 py-1.5 text-sm text-parchment">{error}</p>}
            {data.status.idleOverHour && !busy && (
              <p className="mb-2 text-sm text-candle">This chat was idle over an hour, so the next reply costs more: it re-reads the whole conversation.</p>
            )}
            <label htmlFor="pm-input" className="sr-only">Your message to the product manager</label>
            <textarea id="pm-input" value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={8000}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
              placeholder="Enter to send, Shift+Enter for a new line"
              className="w-full rounded-md border border-stone bg-night px-3 py-2 text-mist placeholder:text-dim" />
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className="text-xs text-dim">Each reply is capped at est. ${data.status.turnBudget.toFixed(2)} and counts toward today&rsquo;s budget.</p>
              <button type="button" onClick={() => void send()} disabled={busy || !draft.trim()}
                className="rounded-md bg-candle px-4 py-1.5 font-medium text-night hover:brightness-110 disabled:opacity-40">
                Send
              </button>
            </div>
          </div>
        </section>

        <MapPanel repo={repo} data={data} onChange={load} />
      </div>
    </div>
  );
}

function Message({ m }: { m: PmMessage }) {
  if (m.role === "vikash") {
    return (
      <div className="ml-auto max-w-[85%] rounded-md bg-stone/70 px-3 py-2">
        <p className="sr-only">You:</p>
        <p className="whitespace-pre-wrap text-parchment">{m.text}</p>
      </div>
    );
  }
  if (m.role === "pm") {
    return (
      <div className="max-w-[90%] rounded-md border border-stone bg-night/60 px-3 py-2">
        <p className="text-xs text-dim">Product manager{m.cost_usd_est != null && <> · est. ${m.cost_usd_est.toFixed(2)}</>}</p>
        <p className="whitespace-pre-wrap">{m.text}</p>
      </div>
    );
  }
  const tone = m.role === "flag" ? "border-wax/60 bg-wax/10" : m.role === "check" ? "border-scout/50 bg-scout/10" : "border-candle/40 bg-candle/10";
  return (
    <div className={`rounded-md border px-3 py-2 text-sm ${tone}`}>
      <p className="text-xs font-medium text-parchment">{ROLE[m.role]}</p>
      <p className="whitespace-pre-wrap">{m.text}</p>
    </div>
  );
}
