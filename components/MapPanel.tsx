"use client";
// The project map panel (step 21.5): the map as a graph or an indented list, item details, Approve map,
// and the PM checks (21.7). Only browser-safe imports (map-types, map-layout).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { count, type LiveItem, mapCounts, type MapLink, refOf } from "@/src/store/map-types";
import { MapGraph, MapLegend } from "./MapGraph";
import { KIND_LABEL, STATUS_LOOK } from "./map-layout";
import type { RoomData } from "./PmRoom";

const VIEW_KEY = "qb.mapView";
const storage = {
  get: (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* a per-browser convenience only */ } },
};

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/pm/map", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error ?? "That didn't work.");
  return out;
}

export function MapPanel({ repo, data, onChange }: { repo: string; data: RoomData; onChange: () => void }) {
  const { map, summary } = data;
  const [view, setView] = useState<"graph" | "list">("graph");
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [approving, setApproving] = useState(false);
  useEffect(() => { if (storage.get(VIEW_KEY) === "list") setView("list"); }, []);
  const choose = (v: "graph" | "list") => { setView(v); storage.set(VIEW_KEY, v); };
  // Sets (doesn't toggle): one click in the graph reaches both the box's button and React Flow's onNodeClick.
  const select = useCallback((id: number) => setSelected(id), []);

  const act = async (body: Record<string, unknown>, ok: (out: any) => string) => {
    try { setMessage({ kind: "ok", text: ok(await post({ repo, ...body })) }); } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    onChange();
  };
  const flagged = useMemo(() => new Set(map.flags.map((f) => f.itemId)), [map.flags]);
  const item = map.items.find((i) => i.id === selected) ?? null;
  const flows = map.items.filter((i) => i.kind === "flow");
  const openChecks = map.checks.filter((c) => c.status === "queued" || c.status === "running");

  return (
    <section aria-labelledby="map-h" className="rounded-lg border border-stone bg-hall/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="map-h" className="text-xl text-parchment">The map</h2>
          <p className="text-sm text-dim">
            {mapCounts(summary)}
            {summary.drafts ? <> · <span className="text-candle">{count(summary.drafts, "draft change")} waiting for you</span></> : " · all approved"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Map view" className="flex overflow-hidden rounded border border-stone text-sm">
            {(["graph", "list"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => choose(v)}
                className={`px-3 py-1 ${view === v ? "bg-stone text-parchment" : "text-dim hover:text-mist"}`}>{v === "graph" ? "Map" : "List"}</button>
            ))}
          </div>
          <button type="button" disabled={!summary.drafts && !summary.toPost} onClick={() => setApproving(true)}
            className="rounded bg-wax px-3 py-1.5 font-medium text-parchment hover:brightness-110 disabled:opacity-40">
            Approve map
          </button>
        </div>
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"}
          className={`mt-3 whitespace-pre-wrap rounded border px-3 py-1.5 text-sm ${message.kind === "error" ? "border-wax/50 bg-wax/15" : "border-scout/40 bg-scout/10"} text-parchment`}>
          {message.text}
        </p>
      )}

      {map.next && (
        <p className="mt-3 rounded border border-candle/40 bg-candle/10 px-3 py-2 text-sm">
          <span className="font-medium text-parchment">Next by the map:</span>{" "}
          <a href={`/quests/${map.next.questId}`} className="text-candle underline">#{map.next.questId} {map.next.title}</a>. {map.next.why}{" "}
          <span className="text-dim">Move it to the War Room on the board when you&rsquo;re ready.</span>
        </p>
      )}

      {map.flags.length > 0 && (
        <div className="mt-3 rounded border border-wax/60 bg-wax/10 px-3 py-2 text-sm">
          <p className="font-medium text-parchment">⚑ Flags from the brain: it says the map is wrong or impossible here. Talk it over with the PM.</p>
          <ul className="mt-1 space-y-1">
            {map.flags.slice(0, 5).map((f) => (
              <li key={`${f.questId}-${f.ts}`}><a href={`/quests/${f.questId}`} className="text-candle underline">Quest #{f.questId}</a>: {f.text}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        {map.items.length === 0 ? (
          <p className="rounded-md border border-dashed border-stone px-4 py-10 text-center text-dim">
            Nothing on the map yet. As you talk, the PM adds flows, quests and decisions here as drafts.
          </p>
        ) : view === "graph" ? (
          <><MapGraph items={map.items} links={map.links} selected={selected} flagged={flagged} onSelect={select} /><MapLegend /></>
        ) : (
          <MapList items={map.items} links={map.links} selected={selected} flagged={flagged} onSelect={select} />
        )}
      </div>

      {item && <ItemDetails item={item} links={map.links} items={map.items} onClose={() => setSelected(null)}
        onCheck={() => void act({ action: "check", flowId: item.id }, () => `Check of ${refOf(item)} queued. The runner runs it when it's free.`)}
        onRemove={() => {
          if (!confirm(`Remove ${refOf(item)} "${item.title}" from the map?${item.quest_id ? ` Quest #${item.quest_id} stays on the board.` : ""}`)) return;
          setSelected(null);
          void act({ action: "remove", itemId: item.id }, (o) => o.note);
        }} />}

      <div className="mt-4 border-t border-stone pt-3">
        <h3 className="text-lg text-parchment">PM checks</h3>
        <p className="text-sm text-dim">When all of a flow&rsquo;s quests are merged, the PM walks its &ldquo;how we&rsquo;ll know it works&rdquo; checks on main. A broken flow gets a fix proposal, never a fix.</p>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={map.autoCheck} onChange={(e) => void act({ action: "autoCheck", on: e.target.checked }, (o) => o.autoCheck ? "Flows are checked automatically once they're done." : "Automatic checks are off. Use Check now.")} />
            Check each flow automatically when it&rsquo;s done
          </label>
          <button type="button" disabled={!flows.some((f) => f.status !== "draft")}
            onClick={() => void act({ action: "check", flowId: null }, () => "A check of the whole project is queued. The runner runs it when it's free.")}
            className="rounded border border-scout/60 px-3 py-1 text-parchment hover:bg-scout/15 disabled:opacity-40">Check the whole project now</button>
          <button type="button" disabled={!flows.some((f) => f.status !== "draft")}
            title="Writes the approved map into docs/usecase.md, plan.md and architecture.md on a quest branch, for you to merge. Also happens after each approval and check."
            onClick={() => void act({ action: "export" }, (o) => o.exported ? `Written into the project's docs on quest #${o.exported.questId}. Merge it from its Changes tab.` : "The project's docs already match the map.")}
            className="rounded border border-stone px-3 py-1 text-parchment hover:bg-stone/50 disabled:opacity-40">Write to the project&rsquo;s docs</button>
        </div>
        {map.checks.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {map.checks.slice(-5).reverse().map((c) => {
              const f = flows.find((x) => x.id === c.flow_id);
              return (
                <li key={c.id} className="text-dim">
                  <span className="text-mist">{c.status === "queued" ? "Waiting for the runner" : c.status === "running" ? "Checking now" : c.status === "done" ? "Checked" : "Check failed"}</span>
                  {": "}{f ? `${refOf(f)} ${f.title}` : "whole project"} ({c.trigger}){c.summary ? `: ${c.summary}` : ""}
                  {c.cost_usd_est != null && <> · est. ${c.cost_usd_est.toFixed(2)}</>}
                </li>
              );
            })}
          </ul>
        )}
        {openChecks.length > 0 && <p className="mt-1 text-xs text-dim">Checks run in the runner (<code className="font-mono">npm run runner</code>), like quests.</p>}
      </div>

      {approving && <ApproveDialog summary={summary} onClose={() => setApproving(false)}
        onConfirm={async () => {
          setApproving(false);
          await act({ action: "approve" }, (o) => `Map approved.${o.posted.length ? ` Posted to the Notice Board: ${o.posted.map((q: { id: number; title: string }) => `#${q.id} ${q.title}`).join(", ")}.` : ""}` +
            (o.exported ? ` The map is written into the project's docs on quest #${o.exported.questId}: merge it from its Changes tab.` : ""));
        }} />}
    </section>
  );
}

/** The indented tree: each flow with the quests that serve it (in dependency order), then decisions, then loose quests. */
function MapList({ items, links, selected, flagged, onSelect }: { items: LiveItem[]; links: MapLink[]; selected: number | null; flagged: Set<number>; onSelect: (id: number) => void }) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const serving = (f: LiveItem) => links.filter((l) => l.kind === "serves" && l.to_id === f.id).map((l) => byId.get(l.from_id)).filter((x): x is LiveItem => !!x);
  const deps = (q: LiveItem) => links.filter((l) => l.kind === "depends_on" && l.from_id === q.id).map((l) => byId.get(l.to_id)).filter((x): x is LiveItem => !!x);
  const linked = new Set(links.filter((l) => l.kind === "serves").map((l) => l.from_id));
  const loose = items.filter((i) => i.kind === "quest" && !linked.has(i.id));
  const Row = ({ i, note }: { i: LiveItem; note?: string }) => (
    <button type="button" onClick={() => onSelect(i.id)} aria-pressed={selected === i.id}
      className={`flex w-full flex-wrap items-baseline gap-x-2 rounded px-2 py-1 text-left hover:bg-stone/50 ${selected === i.id ? "bg-stone/60" : ""}`}>
      <span className="font-mono text-xs text-dim">{refOf(i)}</span>
      {flagged.has(i.id) && <span className="text-[#ff8a95]" title="Flagged by the brain">⚑<span className="sr-only"> flagged by the brain</span></span>}
      <span className="text-parchment">{i.title}</span>
      {i.quest_id && <span className="text-xs text-dim">quest #{i.quest_id}</span>}
      <span className={`text-xs ${STATUS_LOOK[i.live].cls.split(" ").filter((c) => c.startsWith("text-")).join(" ")}`}>{STATUS_LOOK[i.live].label}</span>
      {note && <span className="text-xs text-dim">{note}</span>}
    </button>
  );
  return (
    <ul className="space-y-2">
      {items.filter((i) => i.kind === "flow").map((f) => (
        <li key={f.id}>
          <Row i={f} />
          <ul className="ml-5 border-l border-stone pl-2">
            {serving(f).map((q) => <li key={q.id}><Row i={q} note={deps(q).length ? `after ${deps(q).map(refOf).join(", ")}` : undefined} /></li>)}
            {serving(f).length === 0 && <li className="px-2 py-1 text-sm text-dim">No quests serve this flow yet.</li>}
          </ul>
        </li>
      ))}
      {loose.length > 0 && <li><p className="px-2 text-sm text-candle">Not serving any flow yet (the map can&rsquo;t be approved like this):</p><ul className="ml-5">{loose.map((q) => <li key={q.id}><Row i={q} /></li>)}</ul></li>}
      {items.some((i) => i.kind === "decision") && (
        <li><p className="px-2 pt-2 text-sm text-dim">Decisions</p><ul className="ml-5">{items.filter((i) => i.kind === "decision").map((d) => <li key={d.id}><Row i={d} /></li>)}</ul></li>
      )}
    </ul>
  );
}

function ItemDetails({ item, items, links, onClose, onCheck, onRemove }: {
  item: LiveItem; items: LiveItem[]; links: MapLink[]; onClose: () => void; onCheck: () => void; onRemove: () => void;
}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const rel = (kind: MapLink["kind"], dir: "from" | "to") => links.filter((l) => l.kind === kind && (dir === "from" ? l.from_id : l.to_id) === item.id)
    .map((l) => byId.get(dir === "from" ? l.to_id : l.from_id)).filter((x): x is LiveItem => !!x);
  const list = (xs: LiveItem[]) => xs.map((x) => `${refOf(x)} ${x.title}`).join("; ");
  return (
    <div className="mt-3 rounded-md border border-stone bg-night/60 p-3" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-dim">{KIND_LABEL[item.kind]} {refOf(item)} · {STATUS_LOOK[item.live].label}{item.quest_status ? ` · quest is ${item.quest_status.replace("_", " ")}` : ""}</p>
        <button type="button" onClick={onClose} className="text-sm text-dim hover:text-mist" aria-label="Close details">Close</button>
      </div>
      <h3 className="mt-1 font-sans text-lg font-medium text-parchment">{item.title}</h3>
      <dl className="mt-2 space-y-1.5 text-sm">
        <div><dt className="inline text-dim">Why: </dt><dd className="inline whitespace-pre-wrap">{item.why}</dd></div>
        {item.details && <div><dt className="inline text-dim">Details: </dt><dd className="inline whitespace-pre-wrap">{item.details}</dd></div>}
        {item.acceptance && <div><dt className="inline text-dim">How we&rsquo;ll know it works: </dt><dd className="inline whitespace-pre-wrap">{item.acceptance}</dd></div>}
        {item.check_note && <div><dt className="inline text-dim">Last check: </dt><dd className="inline whitespace-pre-wrap">{item.check_note}</dd></div>}
        {rel("serves", "from").length > 0 && <div><dt className="inline text-dim">Serves: </dt><dd className="inline">{list(rel("serves", "from"))}</dd></div>}
        {rel("serves", "to").length > 0 && <div><dt className="inline text-dim">Quests: </dt><dd className="inline">{list(rel("serves", "to"))}</dd></div>}
        {rel("depends_on", "from").length > 0 && <div><dt className="inline text-dim">Comes after: </dt><dd className="inline">{list(rel("depends_on", "from"))}</dd></div>}
        {rel("uses", "from").length > 0 && <div><dt className="inline text-dim">Uses: </dt><dd className="inline">{list(rel("uses", "from"))}</dd></div>}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        {item.quest_id && <a href={`/quests/${item.quest_id}`} className="rounded border border-stone px-3 py-1 text-parchment hover:bg-stone/50">Open quest #{item.quest_id}</a>}
        {item.kind === "flow" && item.status !== "draft" && <button type="button" onClick={onCheck} className="rounded border border-scout/60 px-3 py-1 text-parchment hover:bg-scout/15">Check now</button>}
        <button type="button" onClick={onRemove} className="rounded border border-wax/60 px-3 py-1 text-parchment hover:bg-wax/20">Remove…</button>
      </div>
    </div>
  );
}

/** "3 flows, 9 quests, 4 decisions": what approving does, and anything that blocks it. Native <dialog>: focus trap and Esc for free. */
function ApproveDialog({ summary, onClose, onConfirm }: { summary: RoomData["summary"]; onClose: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const blocked = summary.problems.length > 0;
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="approve-h" className="parchment m-auto w-[min(34rem,92vw)] rounded-lg p-6 text-ink">
      <h2 id="approve-h" className="text-2xl">Approve the map?</h2>
      <p className="mt-2">
        <strong>{mapCounts(summary)}.</strong>{" "}
        {summary.toPost ? `${summary.toPost} new quest${summary.toPost > 1 ? "s go" : " goes"} to the Notice Board, ordered by their dependencies.` : "No new quests to post."}
      </p>
      <p className="mt-2 text-sm text-ink-soft">This approves <em>what</em> gets built. Each quest&rsquo;s plan still waits for your seal, and nothing starts until you move it to the War Room.</p>
      {blocked && (
        <div role="alert" className="mt-3 rounded bg-wax/10 px-3 py-2 text-sm text-wax">
          <p className="font-medium">Not ready yet. Ask the PM to fix these:</p>
          <ul className="ml-4 list-disc">{summary.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" onClick={() => ref.current?.close()} className="px-2 py-1.5 text-ink-soft hover:underline">Cancel</button>
        <button type="button" disabled={blocked} onClick={onConfirm} className="rounded bg-candle px-4 py-2 font-medium text-night hover:brightness-110 disabled:opacity-40">Approve and post quests</button>
      </div>
    </dialog>
  );
}
