"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { SealPanel } from "@/components/SealPanel";
import { projectName } from "@/src/presence/activity";
import { isDemoApproval } from "@/src/presence/demo";
import { orders, postsByAgent, type PresenceState } from "@/src/presence/reducer";
import type { Soldier } from "@/src/presence/soldiers";
import type { Approval } from "@/src/store/types";
import { CHIP_COLOR, STATE_WORDS, type Placed, type Selection } from "./vocab";

const usd = (n: number) => `$${n.toFixed(2)}`;
const since = (iso: string, now: number) => {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const STATUS_WORD: Record<string, string> = {
  notice_board: "Notice Board", war_room: "War Room", awaiting_seal: "Awaiting your seal", ready: "Ready",
  on_quest: "On quest", trial: "The Trial", completed: "Completed", fallen: "Fallen",
};

export function SidePanel({ selection, state, placed, soldierOf, now, onClose, onSeal }: {
  selection: Selection;
  state: PresenceState;
  placed: Placed[];
  soldierOf: (agent: string) => Soldier;
  now: number;
  onClose: () => void;
  onSeal: (questId: number, approvalId: number) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, [selection]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = selection.kind === "soldier" ? soldierOf(selection.agent).name
    : selection.kind === "battleground" ? `Battleground · ${projectName(selection.repo)}`
    : `Seal · quest #${selection.questId}`;

  return (
    <aside aria-label={title} className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[400px] flex-col overflow-y-auto p-5 shadow-2xl"
      style={{ background: "#120d0c", borderLeft: "1px solid rgb(255 140 70 / 0.3)" }}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="m-0 text-xl" style={{ fontFamily: "var(--font-legion-display)", color: "#f1e4d4" }}>{title}</h2>
        <button ref={closeRef} type="button" className="legion-btn" onClick={onClose}>Close</button>
      </div>
      <div className="mt-4 flex flex-col gap-4 text-[15px]">
        {selection.kind === "soldier" && <SoldierDetails agent={selection.agent} state={state} placed={placed} soldier={soldierOf(selection.agent)} now={now} onSeal={onSeal} />}
        {selection.kind === "battleground" && <BattlegroundDetails repo={selection.repo} state={state} soldierOf={soldierOf} />}
        {selection.kind === "seal" && <SealDetails questId={selection.questId} approvalId={selection.approvalId} state={state} onDone={onClose} />}
      </div>
    </aside>
  );
}

function SoldierDetails({ agent, state, placed, soldier, now, onSeal }: {
  agent: string; state: PresenceState; placed: Placed[]; soldier: Soldier; now: number; onSeal: (q: number, a: number) => void;
}) {
  const shown = placed.find((p) => p.key === agent);
  const posts = postsByAgent(state).get(agent) ?? [];
  const recent = state.recent[agent] ?? [];
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <dt className="text-warm-muted">Agent</dt><dd className="m-0">{agent}</dd>
        <dt className="text-warm-muted">Model</dt><dd className="m-0">{soldier.model}</dd>
        <dt className="text-warm-muted">Now</dt><dd className="m-0">{shown ? STATE_WORDS[shown.state] : "resting in the pool"}</dd>
      </dl>
      {posts.length === 0 && <p className="m-0 text-warm-muted">No task. Resting in the Shadow Pool.</p>}
      {posts.map((p, i) => {
        const q = state.quests[p.questId];
        return (
          <section key={p.questId} className="rounded-xl p-3.5" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.15)" }}>
            <h3 className="legion-label m-0 text-warm-muted">{i === 0 ? "CURRENT TASK" : `ALSO ON (×${i + 1})`}</h3>
            <Link href={`/quests/${p.questId}`} className="mt-1 block font-semibold hover:underline">#{p.questId} {q?.title ?? ""}</Link>
            <p className="m-0 text-sm text-warm-muted">{q ? projectName(q.repo_path) : ""}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-warm-muted">Activity</dt><dd className="m-0">{p.activity?.text ?? STATE_WORDS[p.state]}</dd>
              <dt className="text-warm-muted">Time on task</dt><dd className="m-0">{since(p.startedAt, now)}</dd>
              <dt className="text-warm-muted">Quest est. cost so far</dt><dd className="m-0">{q ? usd(q.spent) : "n/a"}</dd>
            </dl>
            <p className="mt-1 text-xs text-warm-muted">Cost is logged per run and model, not per agent, so this is the whole quest's estimate.</p>
            {p.state === "waiting" && p.approvalId != null && (
              <button type="button" className="legion-btn mt-2" onClick={() => onSeal(p.questId, p.approvalId!)}>Open the seal</button>
            )}
          </section>
        );
      })}
      <section>
        <h3 className="legion-label m-0 text-warm-muted">LAST {recent.length || ""} EVENTS</h3>
        {recent.length === 0 ? <p className="m-0 mt-1 text-sm text-warm-muted">None seen yet.</p> : (
          <ol className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-sm">
            {[...recent].reverse().map((e) => (
              <li key={e.id} className="flex gap-2"><span className="shrink-0 text-warm-muted">{clock(e.ts)}</span><span className="min-w-0 break-words">{e.summary}</span></li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

function BattlegroundDetails({ repo, state, soldierOf }: { repo: string; state: PresenceState; soldierOf: (a: string) => Soldier }) {
  const same = (r: string) => r.toLowerCase().replace(/[\\/]+$/, "") === repo.toLowerCase().replace(/[\\/]+$/, "");
  const active = orders(state).filter((o) => same(o.quest.repo_path));
  const activeIds = new Set(active.map((o) => o.quest.id));
  const recent = Object.values(state.quests).filter((q) => same(q.repo_path) && !activeIds.has(q.id))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6);
  return (
    <>
      <section>
        <h3 className="legion-label m-0 text-warm-muted">ACTIVE TASKS</h3>
        {active.length === 0 && <p className="m-0 mt-1 text-sm text-warm-muted">None right now.</p>}
        <ul className="m-0 mt-1 flex list-none flex-col gap-2 p-0">
          {active.map((o) => (
            <li key={o.quest.id} className="rounded-xl p-3" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.15)" }}>
              <Link href={`/quests/${o.quest.id}`} className="font-semibold hover:underline">#{o.quest.id} {o.quest.title}</Link>
              <div className="mt-1 flex justify-between gap-2 text-sm text-warm-muted">
                <span>{o.agent ? soldierOf(o.agent).name : "no soldier yet"}</span>
                <span className="rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: CHIP_COLOR[o.chip] }}>{o.chip}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="legion-label m-0 text-warm-muted">RECENT TASKS (LAST 7 DAYS)</h3>
        {recent.length === 0 && <p className="m-0 mt-1 text-sm text-warm-muted">None.</p>}
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-sm">
          {recent.map((q) => (
            <li key={q.id} className="flex justify-between gap-2">
              <Link href={`/quests/${q.id}`} className="min-w-0 truncate hover:underline">#{q.id} {q.title}</Link>
              <span className="shrink-0 text-warm-muted">{STATUS_WORD[q.status] ?? q.status}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** The real approval flow: the existing SealPanel and its existing /api/approvals/[id] action. Nothing new. */
function SealDetails({ questId, approvalId, state, onDone }: { questId: number; approvalId: number; state: PresenceState; onDone: () => void }) {
  const [approval, setApproval] = useState<Approval | null | "gone">(null);
  const [error, setError] = useState<string | null>(null);
  const demo = isDemoApproval(approvalId);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/quests/${questId}`);
      if (!res.ok) throw new Error((await res.json()).error ?? "Couldn't load the quest.");
      const data = (await res.json()) as { approvals: Approval[] };
      const a = data.approvals.find((x) => x.id === approvalId && x.status === "pending");
      setApproval(a ?? "gone");
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, [questId, approvalId]);
  useEffect(() => { if (!demo) void load(); }, [demo, load]);
  const q = state.quests[questId];

  return (
    <>
      <p className="m-0">
        <Link href={`/quests/${questId}`} className="font-semibold hover:underline">#{questId} {q?.title ?? ""}</Link>
        {q && <span className="text-warm-muted"> · {projectName(q.repo_path)}</span>}
      </p>
      {demo && <p className="m-0 rounded-xl p-3 text-sm" style={{ background: "#17110f" }}>Demo mode: this seal is part of the script and does nothing. In live mode it opens the real approval for the quest, the same one as on the quest page.</p>}
      {!demo && error && <p role="alert" className="m-0 text-sm" style={{ color: "#ff8a7a" }}>{error}</p>}
      {!demo && approval === "gone" && <p className="m-0 text-sm text-warm-muted">This request was already decided. The quest page has the details.</p>}
      {!demo && approval && approval !== "gone" && (
        <div className="text-ink">
          <SealPanel approval={approval} onDecided={() => { onDone(); }} />
        </div>
      )}
    </>
  );
}
