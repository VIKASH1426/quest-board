"use client";
import Link from "next/link";
import { useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEMO_STEPS } from "@/src/presence/demo";
import { projectName } from "@/src/presence/activity";
import type { Lane } from "@/src/presence/queue";
import {
  battlegrounds, orders, postsByAgent, throneSeals, wardenState,
  type Order, type PresenceState, type WardenState,
} from "@/src/presence/reducer";
import { buildSoldiers, fallbackSoldier, NAMED } from "@/src/presence/soldiers";
import type { SoldierState } from "@/src/presence/types";
import {
  battlegroundRects, MAX_BATTLEGROUNDS, ORDERS, POOL, poolSpot, SPOTS_PER_BATTLEGROUND, STAGE, THRONE, workSpot,
  type Point, type Rect,
} from "./geometry";
import { useLegionSettings } from "./settings";
import { SidePanel } from "./SidePanel";
import { SealIcon } from "./Silhouettes";
import { artFrom, SkinsPanel, useSkin } from "./SkinsPanel";
import { SoldierToken, type SoldierArt } from "./SoldierToken";
import { skinNames } from "@/src/presence/skins";
import { unlockAudio, useLegionSounds } from "./sound";
import { useDemo, useLanes, useLivePresence, useNow, type Mode } from "./usePresence";
import { CHIP_COLOR, DIFFICULTY, STATE_WORDS, type Placed, type Selection } from "./vocab";

const BG_AURA = ["#5fd3c8", "#a98bff", "#ff9a4d"];
const WARDEN_TEXT: Record<WardenState, string> = {
  idle: "the Warden waits", planning: "studying the orders…", routing: "to your posts.", watching: "watching the legion",
};
const FIELD_STATES: SoldierState[] = ["marching", "working", "waiting", "fallen"];

/** Pool order: the named soldiers first, then everyone else alphabetically. The brain sits on the Throne. */
function poolOrder(agents: string[]): string[] {
  const named = Object.keys(NAMED).filter((a) => a !== "brain" && agents.includes(a));
  return [...named, ...agents.filter((a) => a !== "brain" && !NAMED[a]).sort()];
}

/** Work spots are handed out per battleground and kept while occupied, so soldiers never overlap or shuffle. */
function useSpots() {
  const spots = useRef(new Map<string, number>());
  return (occupants: { key: string; bg: number }[]) => {
    const live = new Set(occupants.map((o) => o.key));
    for (const k of [...spots.current.keys()]) if (!live.has(k)) spots.current.delete(k);
    const used = new Map<number, Set<number>>();
    for (const o of occupants) {
      const s = spots.current.get(o.key);
      if (s != null && Math.floor(s / 100) === o.bg) (used.get(o.bg) ?? used.set(o.bg, new Set()).get(o.bg)!).add(s % 100);
      else spots.current.delete(o.key);
    }
    for (const o of occupants) {
      if (spots.current.has(o.key)) continue;
      const taken = used.get(o.bg) ?? used.set(o.bg, new Set()).get(o.bg)!;
      let k = 0;
      while (taken.has(k)) k++;
      taken.add(k);
      spots.current.set(o.key, o.bg * 100 + k);
    }
    return (key: string) => (spots.current.get(key) ?? 0) % 100;
  };
}

export function LegionRoom() {
  const [mode, setMode] = useState<Mode>("live");
  const [listView, setListView] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [skinsOpen, setSkinsOpen] = useState(false);
  const [settings, updateSettings] = useLegionSettings();
  // Reduced motion is a browser-only fact: use it after mount, or server and browser HTML differ (hydration error).
  const prefersReduced = useReducedMotion();
  const [reduced, setReduced] = useState(false);
  useEffect(() => { setReduced(!!prefersReduced); }, [prefersReduced]);
  const now = useNow(500);
  // /legion?demo=1 opens straight in demo mode (read after mount, so server and browser HTML match).
  useEffect(() => { if (new URLSearchParams(window.location.search).has("demo")) setMode("demo"); }, []);

  const live = useLivePresence(mode === "live");
  const demo = useDemo(mode === "demo");
  const st: PresenceState = mode === "demo" ? demo.state : live.state;
  const roster = mode === "demo" ? demo.roster : live.roster;

  // Names: the skin's displayName, then Vikash's own renames on top. Art: the active skin, else the silhouettes.
  const skin = useSkin(settings.skin);
  const skinNameMap = useMemo(() => skinNames(skin?.manifest ?? null), [skin]);
  const soldiers = useMemo(() => buildSoldiers(roster, { ...skinNameMap, ...settings.names }), [roster, skinNameMap, settings.names]);
  const defaultNames = useMemo(() => Object.fromEntries(Object.values(buildSoldiers(roster, skinNameMap)).map((s) => [s.agent, s.name])), [roster, skinNameMap]);
  const soldierOf = (agent: string) => soldiers[agent] ?? fallbackSoldier(agent);
  const byAgent = useMemo(() => postsByAgent(st), [st]);
  // Agents in the pool: the roster, plus anyone the log mentions that the roster doesn't know.
  const agents = useMemo(() => poolOrder([...new Set([...Object.keys(roster), ...byAgent.keys()])]), [roster, byAgent]);
  const lanes = useLanes(st, agents, `${mode}:${mode === "demo" && demo.step === -1 ? "reset" : "run"}`);

  // Hidden tab: pause background effects.
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  // Battlegrounds and who stands where.
  const bgs = battlegrounds(st);
  const rects = battlegroundRects(bgs.length);
  const bgOfQuest = (q: number | null) => (q == null ? -1 : bgs.findIndex((b, i) => i < MAX_BATTLEGROUNDS && b.questIds.includes(q)));
  const occupants: { key: string; bg: number }[] = [];
  for (const a of agents) {
    const l: Lane | undefined = lanes[a];
    if (l && FIELD_STATES.includes(l.shown.state) && bgOfQuest(l.shown.questId) >= 0) occupants.push({ key: `${a}#${l.shown.questId}`, bg: bgOfQuest(l.shown.questId) });
    for (const p of (byAgent.get(a) ?? []).slice(1)) if (bgOfQuest(p.questId) >= 0) occupants.push({ key: `${a}#${p.questId}~echo`, bg: bgOfQuest(p.questId) });
  }
  const assignSpots = useSpots();
  const spotOf = assignSpots(occupants);
  const fieldPos = (key: string, q: number | null): Point | null => {
    const bg = bgOfQuest(q);
    return bg >= 0 ? workSpot(rects[bg], Math.min(spotOf(key), SPOTS_PER_BATTLEGROUND - 1)) : null;
  };

  const placed: Placed[] = [];
  agents.forEach((a, i) => {
    const l = lanes[a];
    const s = l?.shown;
    const state: SoldierState = s?.state ?? "idle";
    const home = poolSpot(i);
    const pos = FIELD_STATES.includes(state) ? fieldPos(`${a}#${s?.questId}`, s?.questId ?? null) ?? home : home;
    placed.push({ key: a, agent: a, soldier: soldierOf(a), state, questId: s?.questId ?? null, pos, activity: s?.activity ?? null, bubble: s?.bubble ?? null, approvalId: s?.approvalId ?? null });
    (byAgent.get(a) ?? []).slice(1).forEach((p, k) => {
      const at = fieldPos(`${a}#${p.questId}~echo`, p.questId);
      if (!at) return;
      const echoState: SoldierState = p.state === "rising" ? "marching" : p.state;
      placed.push({ key: `${a}#${p.questId}~echo`, agent: a, soldier: soldierOf(a), state: echoState, questId: p.questId, pos: at, activity: p.activity, bubble: p.bubble, approvalId: p.approvalId, echo: k + 2 });
    });
  });

  const where = (q: number | null) => (q != null && st.quests[q] ? projectName(st.quests[q].repo_path) : null);
  const labelOf = (p: Placed) => {
    const place = where(p.questId);
    const doing = p.state === "working" && p.activity ? `: ${p.activity.text}` : "";
    return `${p.soldier.name}${p.echo ? ` (×${p.echo})` : ""}, ${p.agent}, ${STATE_WORDS[p.state]}${doing}${place && p.state !== "idle" ? ` in ${place}` : ""}`;
  };

  const warden = wardenState(st, now);
  const seals = throneSeals(st);
  const orderList = orders(st);
  const latest = st.log.at(-1);
  const latestText = latest ? `${latest.agent ? `${soldierOf(latest.agent).name} ` : ""}${latest.text}` : "No activity yet. Soldiers wake when the brain hands out work.";
  const hovered = placed.find((p) => p.key === hover);
  useLegionSounds(settings.sound, lanes, st.approvals.length);

  return (
    <div className={`legion min-h-dvh ${hidden ? "legion-paused" : ""}`}>
      {!reduced && <Embers />}
      <div className="relative mx-auto flex max-w-[1200px] flex-col gap-4 px-4 pb-10 pt-6 sm:px-10">
        <Link href="/" className="text-sm text-warm-muted hover:text-warm hover:underline">Back to the board</Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="legion-title text-3xl text-[#f1e4d4]" style={{ fontFamily: "var(--font-legion-display)" }}>THE LEGION</h1>
            <p className="mt-1 text-[15px] text-warm-muted">
              Idle soldiers sleep in the Shadow Pool. Given a task, they rise and march to the project. Done, they sink back into shadow.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Data source" className="flex gap-1">
              <button type="button" className="legion-btn" aria-pressed={mode === "live"} onClick={() => { setMode("live"); setSelection(null); }}>Live</button>
              <button type="button" className="legion-btn" aria-pressed={mode === "demo"} onClick={() => { setMode("demo"); setSelection(null); }}>Demo</button>
            </div>
            {mode === "demo" && (
              <div role="group" aria-label="Demo controls" className="flex gap-1">
                <button type="button" className="legion-btn" onClick={demo.toggle}>{demo.playing ? "Pause" : "Play"}</button>
                <button type="button" className="legion-btn" onClick={demo.stepOnce} disabled={demo.step >= demo.total - 1}>Step</button>
                <button type="button" className="legion-btn" onClick={demo.reset}>Reset</button>
              </div>
            )}
            <button type="button" className="legion-btn" aria-pressed={listView} onClick={() => setListView((v) => !v)}>List view</button>
            <button type="button" className="legion-btn" onClick={() => setSkinsOpen(true)}>Skins</button>
            <button type="button" className="legion-btn" aria-pressed={settings.sound}
              onClick={() => { if (!settings.sound) unlockAudio(); updateSettings({ sound: !settings.sound }); }}>
              Sound: {settings.sound ? "on" : "off"}
            </button>
          </div>
        </header>

        {skin && !skin.manifest && (
          <p role="alert" className="m-0 rounded-xl px-4 py-2 text-sm" style={{ background: "#2a1110", border: "1px solid #9b2b2b" }}>
            The skin “{settings.skin}” can&apos;t be used: {skin.problems[0]?.message ?? "unknown problem"} Showing the built-in silhouettes. Open Skins and press Validate skin for details.
          </p>
        )}

        {listView && (
          <ListView rows={placed} where={where} questTitle={(q) => (q != null ? st.quests[q]?.title ?? `#${q}` : null)}
            onSelect={(agent) => setSelection({ kind: "soldier", agent })} />
        )}

        {!listView && (
          <ScaledStage>
            <div className="absolute inset-0 rounded-[18px]" style={{ background: "#0b0a0c", border: "1px solid rgb(255 140 70 / 0.18)" }} />
            <ShadowPool reduced={reduced} />
            <Throne state={warden} activity={st.warden.activity?.text ?? null} pending={st.approvals.length}
              seals={seals.map((a) => ({ id: a.id, questId: a.quest_id, project: where(a.quest_id) ?? `#${a.quest_id}` }))}
              onSeal={(questId, approvalId) => setSelection({ kind: "seal", questId, approvalId })} />
            <OrdersBoard orders={orderList} nameOf={(a) => soldierOf(a).name} />
            {rects.map((r, i) => (
              <Battleground key={bgs[i].repo} rect={r} project={bgs[i].project} aura={BG_AURA[i % BG_AURA.length]}
                active={placed.some((p) => (p.state === "working" || p.state === "marching") && bgOfQuest(p.questId) === i)}
                onOpen={() => setSelection({ kind: "battleground", repo: bgs[i].repo })} />
            ))}
            {bgs.length > MAX_BATTLEGROUNDS && (
              <p className="absolute text-xs text-warm-muted" style={{ left: 776, top: 503 }}>+{bgs.length - MAX_BATTLEGROUNDS} more projects in the list view</p>
            )}
            {placed.map((p) => (
              <SoldierToken key={p.key} soldier={p.soldier} state={p.state} pos={p.pos} activity={p.activity}
                bubble={p.bubble} waitingSeal={p.state === "waiting" && p.approvalId != null} echo={p.echo}
                label={labelOf(p)} art={artFor(p)} reduced={reduced}
                onSelect={() => setSelection({ kind: "soldier", agent: p.agent })}
                onSeal={() => p.questId != null && p.approvalId != null && setSelection({ kind: "seal", questId: p.questId, approvalId: p.approvalId })}
                onHover={(on) => setHover(on ? p.key : null)} />
            ))}
            {hovered && <Tooltip p={hovered} text={labelOf(hovered)} />}
          </ScaledStage>
        )}

        <div className="flex flex-wrap gap-3">
          <div role="status" aria-live="polite" className="flex min-w-0 flex-[999_1_520px] items-center gap-3.5 rounded-[14px] px-4 py-3 text-[15px]"
            style={{ border: "1px solid rgb(255 140 70 / 0.2)", background: "#100c0b" }}>
            {mode === "demo" ? (
              <>
                <span className="shrink-0 text-xs font-bold text-ember">STEP {Math.max(demo.step + 1, 0)}/{demo.total}</span>
                <span>{demo.step >= 0 ? DEMO_STEPS[demo.step].caption : "Press Play to start the demo."}</span>
              </>
            ) : (
              <>
                <span className="shrink-0 text-xs font-bold text-ember">{live.conn === "live" ? "LIVE" : live.conn === "connecting" ? "CONNECTING" : "RECONNECTING"}</span>
                <span className="min-w-0 truncate">{latestText}</span>
              </>
            )}
          </div>
          <p className="flex-[1_1_280px] rounded-[14px] px-4 py-3 text-[13px] leading-normal" style={{ border: "1px dashed rgb(160 120 255 / 0.35)", color: "#b3a6c9" }}>
            {mode === "demo" ? "Demo mode replays a scripted story in the browser. It uses no Claude usage and changes nothing." : "Live: follows the runner through the quest log. Nothing here changes how agents run."}
          </p>
        </div>
      </div>
      {selection && (
        <SidePanel selection={selection} state={st} placed={placed} soldierOf={soldierOf} now={now}
          onClose={() => setSelection(null)} onSeal={(questId, approvalId) => setSelection({ kind: "seal", questId, approvalId })} />
      )}
      <SkinsPanel open={skinsOpen} onClose={() => setSkinsOpen(false)} settings={settings} update={updateSettings}
        soldiers={agents.map(soldierOf)} defaults={defaultNames} />
    </div>
  );

  function artFor(p: Placed): SoldierArt | null {
    return artFrom(skin, p.agent, p.state);
  }
}

/** The same soldiers as the map, as a plain table (accessibility, small screens, and >3 battlegrounds). */
function ListView({ rows, where, questTitle, onSelect }: {
  rows: Placed[]; where: (q: number | null) => string | null; questTitle: (q: number | null) => string | null; onSelect: (agent: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-[18px]" style={{ background: "#0b0a0c", border: "1px solid rgb(255 140 70 / 0.18)" }}>
      <table className="w-full border-collapse text-left text-[14px]">
        <caption className="sr-only">The legion: every soldier, what it's doing and where</caption>
        <thead className="text-warm-muted">
          <tr>{["Soldier", "Agent", "State", "Activity", "Task", "Project"].map((h) => <th key={h} scope="col" className="legion-label px-4 py-3 font-bold">{h.toUpperCase()}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.key} className="border-t" style={{ borderColor: "rgb(255 140 70 / 0.1)" }}>
              <td className="px-4 py-2">
                <button type="button" className="font-semibold hover:underline" style={{ color: p.soldier.aura }} onClick={() => onSelect(p.agent)}>
                  {p.soldier.name}{p.echo ? ` ×${p.echo}` : ""}
                </button>
              </td>
              <td className="px-4 py-2 text-warm-muted">{p.agent}</td>
              <td className="px-4 py-2">{STATE_WORDS[p.state]}</td>
              <td className="px-4 py-2">{p.state === "working" ? p.activity?.text ?? "" : p.bubble ?? ""}</td>
              <td className="px-4 py-2">{p.questId != null && p.state !== "idle" ? <Link href={`/quests/${p.questId}`} className="hover:underline">#{p.questId} {questTitle(p.questId)}</Link> : ""}</td>
              <td className="px-4 py-2">{p.state !== "idle" ? where(p.questId) ?? "" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One fixed 1120×520 stage, scaled down to fit the window (never up). */
function ScaledStage({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / STAGE.w)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="w-full" style={{ height: STAGE.h * scale }}>
      <div className="relative origin-top-left" style={{ width: STAGE.w, height: STAGE.h, transform: `scale(${scale})`, marginInline: scale === 1 ? "auto" : undefined }}>
        {children}
      </div>
    </div>
  );
}

function Embers() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
      {Array.from({ length: 14 }, (_, j) => (
        <span key={j} className="legion-ember" style={{ left: `${(j * 7.3) % 100}%`, animationDuration: `${9 + (j % 5)}s`, animationDelay: `${j * 0.8}s` }} />
      ))}
    </div>
  );
}

function ShadowPool({ reduced }: { reduced: boolean }) {
  return (
    <div className="absolute overflow-hidden rounded-2xl" style={{ left: POOL.x, top: POOL.y, width: POOL.w, height: POOL.h, background: "#0d0b10", border: "1px solid rgb(160 120 255 / 0.15)" }}>
      <p className="legion-label m-0 px-[18px] py-3.5" style={{ color: "#9c8fb8" }}>THE SHADOW POOL · idle</p>
      <div aria-hidden className="legion-pool absolute rounded-full" style={{ left: 30, top: 120, width: 280, height: 300, background: "radial-gradient(ellipse at center, #1a1424 0%, #0e0a14 55%, transparent 72%)" }} />
      {!reduced && Array.from({ length: 7 }, (_, k) => (
        <span key={k} aria-hidden className="legion-smoke" style={{ left: 50 + k * 35, top: 300 + (k % 3) * 40, ["--dx" as string]: `${(k % 2 ? 1 : -1) * (10 + k * 3)}px`, animationDuration: `${4 + (k % 3)}s`, animationDelay: `${k * 0.7}s` }} />
      ))}
    </div>
  );
}

function Throne({ state, activity, pending, seals, onSeal }: {
  state: WardenState; activity: string | null; pending: number;
  seals: { id: number; questId: number; project: string }[]; onSeal: (questId: number, approvalId: number) => void;
}) {
  const fast = state === "planning" || state === "routing";
  const text = state === "planning" && activity ? `${WARDEN_TEXT.planning} ${activity}` : WARDEN_TEXT[state];
  return (
    <div className="absolute rounded-2xl" style={{ left: THRONE.x, top: THRONE.y, width: THRONE.w, height: THRONE.h, background: "#100c0b", border: "1px solid rgb(255 140 70 / 0.25)" }}>
      <p className="legion-label m-0 px-[18px] py-3.5 text-ember">THE THRONE · the brain</p>
      <div className="throne-glow absolute flex flex-col items-center justify-center gap-1.5"
        role="img" aria-label={`The Warden, the brain: ${state}`}
        style={{ left: 128, top: 52, width: 80, height: 96, borderRadius: "40px 40px 8px 8px", background: "#140d0a", border: "1px solid rgb(255 140 70 / 0.5)", ["--throne-speed" as string]: fast ? "1s" : "4s" }}>
        <div aria-hidden className="soldier-eyes flex gap-3">
          <span className="h-1 w-2 rounded-sm" style={{ background: "#ffb347", boxShadow: "0 0 8px #ff8a33" }} />
          <span className="h-1 w-2 rounded-sm" style={{ background: "#ffb347", boxShadow: "0 0 8px #ff8a33" }} />
        </div>
        <span className="text-xs" style={{ fontFamily: "var(--font-legion-display)", color: "#ffcf9a" }}>WARDEN</span>
      </div>
      {pending > 0 && (
        <span className="absolute left-4 top-[52px] w-[96px] rounded-lg px-2 py-1 text-center text-xs font-semibold leading-tight text-white" style={{ background: "var(--color-chip-needs)" }}>
          {pending} awaiting your seal
        </span>
      )}
      <div className="absolute right-4 top-[52px] flex flex-col gap-1.5">
        {seals.slice(0, 3).map((s) => (
          <button key={s.id} type="button" onClick={() => onSeal(s.questId, s.id)} aria-label={`Open the seal for ${s.project} (quest #${s.questId})`}
            className="legion-seal flex items-center gap-1 rounded-full text-xs text-warm">
            <SealIcon size={24} /><span className="max-w-[70px] truncate">{s.project}</span>
          </button>
        ))}
      </div>
      <p className="absolute inset-x-0 m-0 truncate px-4 text-center text-sm" style={{ top: 162, color: "#c9b7a6" }}>{text}</p>
    </div>
  );
}

function OrdersBoard({ orders, nameOf }: { orders: Order[]; nameOf: (agent: string) => string }) {
  return (
    <div className="absolute flex flex-col rounded-2xl" style={{ left: ORDERS.x, top: ORDERS.y, width: ORDERS.w, height: ORDERS.h, background: "#100c0b", border: "1px solid rgb(255 140 70 / 0.2)" }}>
      <p className="legion-label m-0 px-[18px] pb-1 pt-3.5 text-warm-muted">ORDERS</p>
      {orders.length === 0 && <p className="m-0 px-[18px] pt-3 text-sm text-warm-muted">No live tasks. New quests show here when they reach the War Room.</p>}
      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto px-4 pb-3">
        {orders.map((o) => {
          const d = o.quest.difficulty ? DIFFICULTY[o.quest.difficulty] : null;
          return (
            <li key={o.quest.id} className="mt-2.5 rounded-xl px-3.5 py-3" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.15)" }}>
              <div className="flex justify-between gap-2 text-[15px] font-semibold">
                <Link href={`/quests/${o.quest.id}`} className="min-w-0 truncate hover:underline">{o.quest.title}</Link>
                {d && <span className="shrink-0" style={{ color: d.color }}>{d.name}</span>}
              </div>
              <div className="mt-1.5 flex justify-between gap-2 text-[13px] text-warm-muted">
                <span className="min-w-0 truncate">{o.project}{o.agent ? ` · ${nameOf(o.agent)}` : ""}</span>
                <span className="shrink-0 rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: CHIP_COLOR[o.chip] }}>{o.chip}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Battleground({ rect, project, aura, active, onOpen }: { rect: Rect; project: string; aura: string; active: boolean; onOpen: () => void }) {
  return (
    <div className="battleground" data-active={active}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, background: "#0c0d10", border: `1px solid color-mix(in srgb, ${aura} 35%, transparent)`, ["--aura" as string]: aura }}>
      <button type="button" onClick={onOpen} className="legion-label m-0 block w-full truncate rounded-t-2xl px-[18px] py-3.5 text-left hover:underline" style={{ color: aura }}
        aria-label={`Battleground ${project}: show its tasks`}>
        BATTLEGROUND · {project}
      </button>
    </div>
  );
}

function Tooltip({ p, text }: { p: Placed; text: string }) {
  return (
    <div role="tooltip" className="pointer-events-none absolute z-20 max-w-[260px] rounded-lg px-3 py-2 text-[13px] leading-snug"
      style={{ left: Math.min(p.pos.x + 34, STAGE.w - 270), top: Math.max(p.pos.y - 60, 4), background: "#1c1412", border: `1px solid ${p.soldier.aura}`, color: "#f1e4d4" }}>
      {text}
    </div>
  );
}
