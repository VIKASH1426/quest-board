"use client";
import { AnimatePresence, LayoutGroup } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Project, Quest, Status } from "@/src/store/types";
import { STATUSES } from "@/src/store/types";
import { Themed } from "./bits";
import { FoundProjectDialog } from "./FoundProjectDialog";
import { NewQuestWizard } from "./NewQuestWizard";
import { budgetNotice, type Notice, type QuestSnap, questNotices } from "./notify";
import { QuestCard } from "./QuestCard";

const NOTIFY_KEY = "qb.notify";
const BUDGET_KEY = "qb.budgetWarnedDay";
/** localStorage can throw (blocked site data, private windows): treat that as "no value". */
const store = {
  get: (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* per-browser convenience only */ } },
};

/** Show one browser notification; clicking it brings the board tab forward and opens the quest. */
function show(n: Notice) {
  try {
    const note = new Notification(n.title, { body: n.body, tag: n.tag });
    note.onclick = () => { window.focus(); window.location.href = n.url; };
  } catch { /* notifications unavailable */ }
}

/** On/off switch. Browsers only ask for permission after a click, hence a button rather than a prompt on load. */
function NotifyToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [denied, setDenied] = useState(false);
  // The server has no Notification API, so render nothing until we're in the browser. Checking it during the
  // first render made the server and browser HTML differ (a hydration error).
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(typeof Notification !== "undefined"), []);
  if (!supported) return null;
  return (
    <p className="mx-4 mb-3 text-sm text-dim sm:mx-8">
      {on ? <>Notifications on (needs your seal, passed the Trial, 80% of today&rsquo;s budget). <button type="button" className="text-mist underline" onClick={() => onChange(false)}>Turn off</button></>
        : denied || Notification.permission === "denied" ? "Notifications are blocked for this site in your browser settings."
        : <button type="button" className="text-mist underline" onClick={async () => {
            const p = await Notification.requestPermission();
            if (p === "granted") onChange(true); else setDenied(true);
          }}>Turn on browser notifications</button>}
    </p>
  );
}
import { STATUS_META } from "./theme";

const POLL_MS = 2000;

export type BoardQuest = Quest & { lost?: boolean; spent?: number; budget?: number };
type RunnerStatus = {
  online: boolean; running: { questId: number; mode: string }[]; paused: { reason: string; until: string } | null;
  today: { spent: number; limit: number };
  planUsage: { fiveHour: number | null; sevenDay: number | null; at: string } | null;
};
const pct = (x: number | null) => (x == null ? "?" : `${Math.round(x * 100)}%`);

export function Board() {
  const [quests, setQuests] = useState<BoardQuest[] | null>(null);
  const [runner, setRunner] = useState<RunnerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [foundOpen, setFoundOpen] = useState(false);
  const [unsealed, setUnsealed] = useState<Project[]>([]);
  // "Next by the map" (step 21.6): a suggestion per project; Vikash still moves the quest himself.
  const [mapNext, setMapNext] = useState<{ project: string; name: string; next: { questId: number; title: string; why: string } }[]>([]);
  const [celebrate, setCelebrate] = useState<Set<number>>(new Set());
  const lastStatus = useRef(new Map<number, Status>());
  // Browser notifications (17.3). The on/off choice lives in this browser only (localStorage, wrapped in try).
  const [notifyOn, setNotifyOn] = useState(false);
  const notifyRef = useRef(false);
  const prevSnap = useRef<Map<number, QuestSnap> | null>(null);
  useEffect(() => {
    const on = typeof Notification !== "undefined" && Notification.permission === "granted" && store.get(NOTIFY_KEY) === "1";
    setNotifyOn(on); notifyRef.current = on;
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/quests", { cache: "no-store" });
      if (!res.ok) throw new Error((await res.json()).error);
      const list: BoardQuest[] = await res.json();
      fetch("/api/runner", { cache: "no-store" }).then((r) => r.json()).then((st: RunnerStatus) => {
        setRunner(st);
        const day = new Date().toLocaleDateString("en-CA");
        const n = st.today && budgetNotice(st.today, day, store.get(BUDGET_KEY));
        if (n && notifyRef.current) { show(n); store.set(BUDGET_KEY, day); }
      }).catch(() => setRunner(null));
      fetch("/api/pm/next", { cache: "no-store" }).then((r) => r.json()).then((x) => setMapNext(Array.isArray(x) ? x : [])).catch(() => {});
      fetch("/api/projects", { cache: "no-store" }).then((r) => r.json())
        .then((x: { projects: Project[] }) => setUnsealed(x.projects.filter((p) => p.status === "awaiting_seal"))).catch(() => {});
      // Celebrate quests that just became "completed" (not ones that were already completed on first load).
      const fresh = list.filter((q) => q.status === "completed" && lastStatus.current.has(q.id) && lastStatus.current.get(q.id) !== "completed");
      if (fresh.length) {
        setCelebrate(new Set(fresh.map((q) => q.id)));
        setTimeout(() => setCelebrate(new Set()), 1200);
      }
      lastStatus.current = new Map(list.map((q) => [q.id, q.status]));
      const notices = questNotices(prevSnap.current, list);
      prevSnap.current = new Map(list.map((q) => [q.id, { id: q.id, title: q.title, status: q.status, report: q.report }]));
      if (notifyRef.current) notices.forEach(show);
      setQuests(list);
      setError(null);
    } catch {
      setError("Can't reach the quest store. Is the UI server still running?");
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  // Sub-quest progress per parent (16.4), from the quest list we already have.
  const subQuests = new Map<number, { done: number; total: number }>();
  for (const q of quests ?? []) {
    if (q.parent_id == null) continue;
    const p = subQuests.get(q.parent_id) ?? { done: 0, total: 0 };
    subQuests.set(q.parent_id, { done: p.done + (q.status === "completed" ? 1 : 0), total: p.total + 1 });
  }

  // The runner's next pick (17.1): planning first (War Room), then execution (Ready); priority, then age, within each.
  const byQueue = (st: Status) => (quests ?? []).filter((q) => q.status === st).sort((a, b) => a.priority - b.priority || a.id - b.id)[0];
  const nextUp = (byQueue("war_room") ?? byQueue("ready"))?.id;

  async function setPriority(id: number, priority: number) {
    const res = await fetch(`/api/quests/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ priority }) });
    if (!res.ok) setError((await res.json()).error ?? "Couldn't change the priority.");
    void load();
  }

  async function move(id: number, to: Status) {
    const res = await fetch(`/api/quests/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: to }),
    });
    if (!res.ok) setError((await res.json()).error);
    await load();
  }

  async function sealProject(id: number) {
    const res = await fetch(`/api/projects/${id}`, { method: "POST" });
    const body = await res.json();
    if (!res.ok) setError(body.error);
    // "Discuss it first" (step 21): no quest was posted; the PM chat is the next step.
    else if (!body.quest) { window.location.href = `/pm?repo=${encodeURIComponent(body.project.path)}`; return; }
    await load();
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-end justify-between gap-4 px-4 pb-4 pt-6 sm:px-8">
        <div>
          <h1 className="text-4xl text-parchment sm:text-5xl">Quest Board</h1>
          <p className="mt-1 text-dim">Post coding quests, seal the plans, and watch the party work.</p>
          <nav aria-label="Pages" className="mt-2 flex gap-4 text-sm">
            <a href="/party" className="text-mist underline-offset-2 hover:underline">The party</a>
            <a href="/legion" className="text-mist underline-offset-2 hover:underline">The Legion</a>
            <a href="/guild" className="text-mist underline-offset-2 hover:underline">Guild report</a>
            <a href="/projects" className="text-mist underline-offset-2 hover:underline">Projects</a>
            <a href="/schedules" className="text-mist underline-offset-2 hover:underline">Schedules</a>
            <a href="/quests" className="text-mist underline-offset-2 hover:underline">History</a>
          </nav>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFoundOpen(true)}
            className="rounded-md border border-candle/60 px-4 py-2 font-medium text-parchment hover:bg-candle/15"
          >
            Found a project
          </button>
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="rounded-md bg-candle px-4 py-2 font-medium text-night shadow-[0_6px_20px_-8px_rgb(255_120_50/0.8)] hover:brightness-110"
          >
            Post a quest
          </button>
        </div>
      </header>

      {unsealed.length > 0 && (
        <section aria-label="New projects awaiting your seal" className="mx-4 mb-3 space-y-2 sm:mx-8">
          {unsealed.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-wax/50 bg-wax/10 px-4 py-3 text-parchment">
              <p className="min-w-0">
                <span className="font-display text-lg">New project &ldquo;{p.name}&rdquo; awaits your seal.</span>{" "}
                <span className="text-dim">
                  Created at <span className="break-all font-mono text-sm text-mist">{p.path}</span> (commit {p.commit_sha}).
                  Sealing lets agents work there and posts its first quest.
                </span>
              </p>
              <button type="button" onClick={() => void sealProject(p.id)} className="rounded bg-wax px-3 py-1.5 font-medium text-parchment hover:brightness-110">
                Seal project
              </button>
            </div>
          ))}
        </section>
      )}

      {runner?.paused && (
        <div role="alert" className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-candle/60 bg-candle/15 px-4 py-3 text-parchment sm:mx-8">
          <p>
            <span className="font-display text-lg text-candle">The guild rests.</span>{" "}
            The queue is paused: {runner.paused.reason}. It resumes by itself at{" "}
            {new Date(runner.paused.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
          </p>
          <button
            type="button"
            onClick={async () => { await fetch("/api/runner", { method: "POST" }); void load(); }}
            className="rounded bg-candle px-3 py-1.5 font-medium text-night hover:brightness-110"
          >
            Resume now
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mx-4 mb-3 rounded-md border border-wax/50 bg-wax/15 px-4 py-2 text-parchment sm:mx-8">
          {error}
        </p>
      )}

      <p className="mx-4 mb-3 text-sm text-dim sm:mx-8" aria-live="polite">
        {runner === null ? "Checking the runner…"
          : !runner.online ? <>Runner offline. Quests won't move until you start it with <code className="font-mono text-mist">npm run runner</code>.</>
          : runner.running.length ? `Runner online, ${runner.running.map((r) => `${r.mode === "plan" ? "planning" : "working on"} quest #${r.questId}`).join(" and ")}.`
          : "Runner online and waiting for quests."}
      </p>

      {runner?.today && <UsageBar today={runner.today} planUsage={runner.planUsage} />}

      <NotifyToggle on={notifyOn} onChange={(on) => { setNotifyOn(on); notifyRef.current = on; store.set(NOTIFY_KEY, on ? "1" : "0"); }} />

      {mapNext.length > 0 && (
        <ul aria-label="Next quests by the project maps" className="mx-4 mb-3 space-y-1 text-sm sm:mx-8">
          {mapNext.map((s) => (
            <li key={s.project} className="text-dim">
              <span className="text-candle">Next by the {s.name} map:</span>{" "}
              <a href={`/quests/${s.next.questId}`} className="text-mist underline-offset-2 hover:underline">#{s.next.questId} {s.next.title}</a>. {s.next.why}{" "}
              <a href={`/pm?repo=${encodeURIComponent(s.project)}`} className="text-mist underline underline-offset-2">Open the map</a>
            </li>
          ))}
        </ul>
      )}

      <LayoutGroup>
        <main
          aria-label="Quest columns"
          className="flex flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-8 sm:px-8"
        >
          {STATUSES.map((status) => {
            const meta = STATUS_META[status];
            const inLane = (quests ?? []).filter((q) => q.status === status);
            const quiet = status === "completed" || status === "fallen";
            return (
              <section
                key={status}
                aria-labelledby={`lane-${status}`}
                className={`lane flex w-[17rem] shrink-0 snap-start flex-col rounded-lg p-3 ${quiet ? "opacity-80" : ""}`}
              >
                <h2 id={`lane-${status}`} className="mb-3 flex items-start justify-between gap-2 text-lg text-parchment">
                  <Themed name={meta.name} meaning={meta.meaning} />
                  <span className="rounded-full bg-stone px-2 font-sans text-sm text-mist" aria-label={`${inLane.length} quests`}>
                    {inLane.length}
                  </span>
                </h2>
                <ul className="flex flex-1 flex-col gap-3">
                  <AnimatePresence mode="popLayout">
                    {inLane.map((q) => (
                      <QuestCard key={q.id} quest={q} onMove={move} celebrating={celebrate.has(q.id)} subQuests={subQuests.get(q.id)} isNext={q.id === nextUp} onPriority={setPriority} />
                    ))}
                  </AnimatePresence>
                  {quests && inLane.length === 0 && <li className="px-1 text-sm text-dim">{meta.empty}</li>}
                </ul>
              </section>
            );
          })}
        </main>
      </LayoutGroup>

      <NewQuestWizard open={wizardOpen} onClose={() => setWizardOpen(false)} onCreated={load} />
      <FoundProjectDialog open={foundOpen} onClose={() => setFoundOpen(false)} onFounded={load} />
    </div>
  );
}

/**
 * Today's est. spend against the daily budget (step 13.5), plus the real plan usage as last seen in a run.
 * The meter is a native <meter>, so screen readers announce it as a gauge.
 */
function UsageBar({ today, planUsage }: { today: RunnerStatus["today"]; planUsage: RunnerStatus["planUsage"] }) {
  const over = today.spent >= today.limit;
  return (
    <div className="mx-4 mb-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-dim sm:mx-8">
      <label className="flex items-center gap-2">
        <span>
          Today: <span className={over ? "font-medium text-wax" : "text-mist"}>est. ${today.spent.toFixed(2)}</span> of ${today.limit.toFixed(2)}
        </span>
        <meter min={0} max={today.limit} low={today.limit * 0.6} high={today.limit * 0.8} optimum={0} value={Math.min(today.spent, today.limit)} className="h-2 w-28" />
      </label>
      {planUsage && (
        <span title="From the last run's stream. It only updates when a run happens.">
          Claude plan: 5-hour {pct(planUsage.fiveHour)}, weekly {pct(planUsage.sevenDay)}{" "}
          <span className="text-xs">(as of {new Date(planUsage.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})</span>
        </span>
      )}
    </div>
  );
}
