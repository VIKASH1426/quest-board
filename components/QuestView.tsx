"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Approval, Quest, QuestEvent } from "@/src/store/types";
import { Avatar, Medal, Themed } from "./bits";
import { ChangesView } from "./ChangesView";
import { SealPanel } from "./SealPanel";
import { CLASSES, EVENT_LABEL, PARTY, STATUS_META, classOf } from "./theme";

const POLL_MS = 1500;
const ACTIVE_WINDOW_MS = 90_000; // an agent "is working" if it logged something in the last 90s
const WORKING: Quest["status"][] = ["war_room", "on_quest", "trial"];

type Budget = { total: number; spent: number; left: number; raiseBy: number };
type Link = { id: number; title: string; status: Quest["status"] };
type Data = { quest: Quest; approvals: Approval[]; events: QuestEvent[]; budget: Budget; parent: Link | null; children: Link[] };
const usd = (n: number) => `$${n.toFixed(2)}`;

// Show "Notice Board → War Room" instead of the raw "notice_board → war_room" codes.
const STATUS_RE = new RegExp(`\\b(${Object.keys(STATUS_META).join("|")})\\b`, "g");
const readable = (s: string) => s.replace(STATUS_RE, (k) => STATUS_META[k as keyof typeof STATUS_META].name);

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function QuestView({ id }: { id: number }) {
  const [quest, setQuest] = useState<Quest | null>(null);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [budget, setBudget] = useState<Budget | null>(null);
  const [tab, setTab] = useState<"log" | "changes">("log");
  const [family, setFamily] = useState<{ parent: Link | null; children: Link[] }>({ parent: null, children: [] });
  // ?tab=changes opens the Changes tab (a link you can keep). Read after mount: there's no window on the server.
  useEffect(() => { if (new URLSearchParams(window.location.search).get("tab") === "changes") setTab("changes"); }, []);
  const [error, setError] = useState<string | null>(null);
  const lastId = useRef(0);

  const load = useCallback(async () => {
    try {
      // Only ask for events newer than the last one we have: cheap polling.
      const res = await fetch(`/api/quests/${id}?after=${lastId.current}`, { cache: "no-store" });
      if (!res.ok) { setError((await res.json()).error); return; }
      const d: Data = await res.json();
      setQuest(d.quest);
      setApprovals(d.approvals);
      setBudget(d.budget);
      setFamily({ parent: d.parent, children: d.children });
      if (d.events.length) {
        lastId.current = d.events.at(-1)!.id;
        // Two requests can overlap (React dev mode runs the first one twice; a slow poll can meet the next one),
        // and both may return the same events. Keep each event id once.
        setEvents((prev) => {
          const seen = new Set(prev.map((e) => e.id));
          return [...prev, ...d.events.filter((e) => !seen.has(e.id))];
        });
      }
      setError(null);
    } catch {
      setError("Can't reach the quest store. Is the UI server still running?");
    }
  }, [id]);

  useEffect(() => {
    void load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  if (!quest) {
    return <main className="p-8 text-dim">{error ?? "Unrolling the quest scroll…"}</main>;
  }

  const meta = STATUS_META[quest.status];
  const working = WORKING.includes(quest.status);
  const recent = new Set(
    events.filter((e) => Date.now() - Date.parse(e.ts) < ACTIVE_WINDOW_MS).map((e) => e.agent),
  );
  const isActive = (agent: string) => working && (recent.has(agent) || quest.assigned_agent === agent);
  const pending = approvals.find((a) => a.status === "pending");
  // Over budget = the runner won't start another run (less than $0.05 left), or the last run hit its cap.
  const lastRunnerNote = [...events].reverse().find((e) => e.agent === "runner" && e.type === "error");
  const overBudget = !!budget && (budget.left < 0.05 || !!lastRunnerNote?.summary.startsWith("Over budget"));

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-8">
      <Link href="/" className="text-dim hover:text-mist hover:underline">Back to the board</Link>

      <header className="mt-4">
        <h1 className="text-3xl text-parchment sm:text-4xl">{quest.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="text-dim">Quest #{quest.id}</span>
          <Themed name={meta.name} meaning={meta.meaning} className="text-candle" />
          <Medal difficulty={quest.difficulty} />
          {quest.branch && <code className="font-mono text-sm text-mist">{quest.branch}</code>}
          {!!quest.needs_browser && <span className="text-sm text-scout">Needs a browser</span>}
          {quest.attempts > 0 && <span className="text-sm text-dim">Attempts: {quest.attempts}</span>}
          {quest.review_loops > 0 && <span className="text-sm text-dim">Review loops: {quest.review_loops}</span>}
          {budget && (
            <span className={`text-sm ${budget.left < 0.05 ? "text-wax" : "text-dim"}`} title="Estimated cost so far, of this quest's budget">
              est. {usd(budget.spent)} of {usd(budget.total)} budget
            </span>
          )}
        </div>
        <p className="mt-2 font-mono text-sm text-dim">{quest.repo_path}</p>
        {family.parent && (
          <p className="mt-2 text-sm text-mist">
            Sub-quest of <Link href={`/quests/${family.parent.id}`} className="underline">#{family.parent.id} {family.parent.title}</Link>{" "}
            <span className="text-dim">({STATUS_META[family.parent.status].name})</span>
          </p>
        )}
        {family.children.length > 0 && (
          <section aria-label="Sub-quests" className="mt-3">
            <p className="text-sm text-mist">Sub-quests ({family.children.filter((c) => c.status === "completed").length} of {family.children.length} completed):</p>
            <ul className="mt-1 space-y-0.5 text-sm">
              {family.children.map((c) => (
                <li key={c.id}>
                  <Link href={`/quests/${c.id}`} className="text-mist underline">#{c.id} {c.title}</Link>{" "}
                  <span className="text-dim">({STATUS_META[c.status].name})</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </header>

      {error && <p role="alert" className="mt-4 rounded-md border border-wax/50 bg-wax/15 px-4 py-2 text-parchment">{error}</p>}

      <section aria-labelledby="party-h" className="mt-8">
        <h2 id="party-h" className="text-xl text-parchment">The party</h2>
        <ul className="mt-3 flex flex-wrap gap-5">
          {PARTY.map((p) => {
            const active = isActive(p.id);
            const c = CLASSES[p.cls];
            return (
              <li key={p.id} className="flex w-28 flex-col items-center text-center">
                <Avatar agent={p.id} size={56} active={active} />
                <span className={`mt-2 text-sm ${active ? "text-parchment" : "text-mist"}`}>{p.title}</span>
                <span className="text-xs text-dim">{c.name}, {c.model}</span>
                <span className={`text-xs ${active ? "text-candle" : "text-transparent"}`} aria-live="polite">
                  {active ? "Working" : "Idle"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {pending && <SealPanel key={pending.id} approval={pending} onDecided={load} />}
      {!pending && quest.status === "awaiting_seal" && (
        <section className="mt-8 rounded-lg border border-candle/40 bg-candle/10 px-5 py-4">
          <h2 className="text-xl text-candle">Needs your attention</h2>
          <p className="mt-1 text-mist">
            The brain stopped and handed this back to you. Read its final report below. If the work is good, accept it into the Trial and merge the branch yourself.
          </p>
          {overBudget && budget && (
            <p className="mt-2 text-parchment">
              Over budget: this quest has used {usd(budget.spent)} of its {usd(budget.total)} budget (est.). Raising it adds {usd(budget.raiseBy)} and lets the brain continue where it stopped.
            </p>
          )}
          <button
            type="button"
            onClick={async () => {
              const res = await fetch(`/api/quests/${quest.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "trial" }) });
              if (!res.ok) setError((await res.json()).error);
              void load();
            }}
            className="mt-3 rounded-md bg-candle px-4 py-2 font-medium text-night hover:brightness-110"
          >
            Accept into the Trial
          </button>
          {overBudget && (
            <button
              type="button"
              onClick={async () => {
                const res = await fetch(`/api/quests/${quest.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "raise_budget" }) });
                if (!res.ok) setError((await res.json()).error);
                void load();
              }}
              className="ml-3 mt-3 rounded-md border border-candle px-4 py-2 font-medium text-candle hover:bg-candle/15"
            >
              Raise budget and continue
            </button>
          )}
        </section>
      )}

      {quest.status === "trial" && quest.report && (
        <TrialPanel quest={quest} onDone={load} onError={setError}
          changesUsed={events.filter((e) => e.summary.startsWith("Changes requested:")).length} />
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Scroll title="Description" body={quest.description || "No description."} />
        <Scroll title="Plan" body={quest.plan ?? "The brain hasn't written a plan yet."} />
        {quest.report && <Scroll title="Final report" body={quest.report} wide />}
      </div>

      <div role="tablist" aria-label="Quest details" className="mt-10 flex gap-1 border-b border-stone">
        {(["log", "changes"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`panel-${t}`}
            onClick={() => setTab(t)}
            className={`-mb-px rounded-t-md border-b-2 px-4 py-2 font-display text-lg ${tab === t ? "border-candle text-parchment" : "border-transparent text-dim hover:text-mist"}`}
          >
            {t === "log" ? "Quest log" : "Changes"}
          </button>
        ))}
      </div>

      {tab === "changes" && (
        <section id="panel-changes" role="tabpanel" aria-labelledby="tab-changes">
          <ChangesView questId={quest.id} refreshKey={quest.updated_at} />
        </section>
      )}

      <section id="panel-log" role="tabpanel" aria-labelledby="tab-log" hidden={tab !== "log"} className="mt-2">
        {events.length === 0 ? (
          <p className="mt-2 text-dim">Nothing logged yet.</p>
        ) : (
          <ol className="mt-3 space-y-1.5">
            {events.map((e) => {
              const cls = classOf(e.agent);
              return (
                <li key={e.id} className="grid grid-cols-[5.5rem_8.5rem_5.5rem_1fr] items-baseline gap-3 rounded px-2 py-1 text-sm odd:bg-hall/60">
                  <time dateTime={e.ts} className="font-mono text-xs text-dim">{time(e.ts)}</time>
                  <span className="flex items-center gap-1.5 truncate" style={{ color: cls ? CLASSES[cls].color : "var(--color-mist)" }}>
                    {cls && <Avatar agent={e.agent} size={18} />}
                    {e.agent}
                  </span>
                  <span className={e.type === "error" ? "text-wax" : "text-dim"}>{EVENT_LABEL[e.type]}</span>
                  <span className="whitespace-pre-wrap break-words text-mist">
                    {readable(e.summary)}
                    {e.cost_usd_est != null && <span className="ml-2 text-xs text-dim">est. cost ${e.cost_usd_est.toFixed(3)}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </main>
  );
}

/** Trial complete (step 14): merge the branch, or (14.3) send it back with a comment. */
const MAX_CHANGE_REQUESTS = 2; // same cap as the store (src/store/store.ts)

function TrialPanel({ quest, onDone, onError, changesUsed }: { quest: Quest; onDone: () => void; onError: (e: string | null) => void; changesUsed: number }) {
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const left = MAX_CHANGE_REQUESTS - changesUsed;
  const act = async (body: object) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/quests/${quest.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      onError(res.ok ? null : (await res.json()).error);
      onDone();
    } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="trial-h" className="mt-8 rounded-lg border border-scout/40 bg-scout/10 px-5 py-4">
      <h2 id="trial-h" className="text-xl text-scout">Trial complete</h2>
      <p className="mt-1 text-mist">
        Tests and review passed. Check the <strong>Changes</strong> tab, then merge <code className="font-mono">{quest.branch}</code> into your main branch.
        The merge refuses if your copy has uncommitted changes, and undoes itself on a conflict.
      </p>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <button type="button" disabled={busy} onClick={() => void act({ action: "merge" })}
          className="rounded-md bg-scout px-4 py-2 font-medium text-night hover:brightness-110 disabled:opacity-60">
          {busy ? "Working…" : "Merge into main"}
        </button>
      </div>
      <form
        className="mt-5"
        onSubmit={(e) => { e.preventDefault(); if (comment.trim()) void act({ action: "request_changes", comment }).then(() => setComment("")); }}
      >
        <label htmlFor="changes" className="block text-parchment">Or ask for changes</label>
        <p id="changes-hint" className="text-sm text-dim">
          The brain picks up the same session with your comment and runs the Trial again.{" "}
          {left > 0 ? `${left} of ${MAX_CHANGE_REQUESTS} requests left on this quest.` : "You've used both requests on this quest: merge it, reject it, or finish it yourself."}
        </p>
        <textarea id="changes" aria-describedby="changes-hint" value={comment} onChange={(e) => setComment(e.target.value)}
          disabled={left <= 0} rows={3} maxLength={4000}
          className="mt-2 w-full rounded-md border border-stone bg-night px-3 py-2 text-mist placeholder:text-dim disabled:opacity-50"
          placeholder="e.g. Also handle an empty list, and add a test for it." />
        <button type="submit" disabled={busy || left <= 0 || !comment.trim()}
          className="mt-2 rounded-md border border-candle px-4 py-2 font-medium text-candle hover:bg-candle/15 disabled:opacity-50">
          Request changes
        </button>
      </form>
    </section>
  );
}

function Scroll({ title, body, wide = false }: { title: string; body: string; wide?: boolean }) {
  return (
    <section className={`parchment rounded-lg px-5 py-4 ${wide ? "lg:col-span-2" : ""}`}>
      <h2 className="text-lg text-ink">{title}</h2>
      <div className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-[0.95rem] leading-relaxed text-ink">{body}</div>
    </section>
  );
}
