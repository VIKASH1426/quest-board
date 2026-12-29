// Lays the project map out as a top-down tree (step 21.5): flows on top, the quests that serve them below
// (a quest that depends on another sits under it), decisions at the bottom. Pure and browser-safe, so it's unit-tested.
import { Graph, layout } from "@dagrejs/dagre";
import type { LiveItem, MapLink } from "@/src/store/map-types";

export const NODE_W = 210;
export const NODE_H = 78;
const ROOT = "root";

export interface LaidOut {
  nodes: { id: number; x: number; y: number }[];
  /** Drawn edges. `from` is above `to`: flow → quest (serves), dependency → quest (depends_on), quest → decision (uses). */
  edges: { from: number; to: number; kind: MapLink["kind"] }[];
}

export function layoutMap(items: LiveItem[], links: MapLink[]): LaidOut {
  const g = new Graph();
  g.setGraph({ rankdir: "TB", nodesep: 28, ranksep: 64, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(items.map((i) => i.id));
  for (const i of items) g.setNode(String(i.id), { width: NODE_W, height: NODE_H });
  // Edges point down the page, so "serves" (quest → flow) is drawn flow → quest, the way people read a plan.
  const edges = links.filter((l) => ids.has(l.from_id) && ids.has(l.to_id)).map((l) =>
    l.kind === "uses" ? { from: l.from_id, to: l.to_id, kind: l.kind } : { from: l.to_id, to: l.from_id, kind: l.kind });
  for (const e of edges) g.setEdge(String(e.from), String(e.to));
  // dagre puts each box near what it links to, so a flow whose only quest comes late would sink to the middle.
  // An invisible root above every flow, with heavy links, keeps all flows in the top row.
  const flows = items.filter((i) => i.kind === "flow");
  if (flows.length) {
    g.setNode(ROOT, { width: 1, height: 1 });
    for (const f of flows) g.setEdge(ROOT, String(f.id), { weight: 50 });
  }
  layout(g);
  const top = flows.length ? Math.min(...flows.map((f) => g.node(String(f.id)).y)) - NODE_H / 2 : 0;
  return {
    nodes: items.map((i) => {
      const n = g.node(String(i.id));
      // dagre gives centres; React Flow wants corners. Shift up so the (hidden) root's row doesn't leave a gap.
      return { id: i.id, x: n.x - NODE_W / 2, y: n.y - NODE_H / 2 - top };
    }),
    edges,
  };
}

/** Status words and styles, shared by the graph and the list. Text is always shown, so colour is never the only signal. */
export const STATUS_LOOK: Record<LiveItem["live"], { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "border-dashed border-dim/70 text-dim" },
  approved: { label: "Approved", cls: "border-mist/40 text-mist" },
  done: { label: "Done", cls: "border-scout/70 text-scout" },
  checked_ok: { label: "✔ Checked: works", cls: "border-scout text-scout" },
  checked_fail: { label: "✘ Checked: broken", cls: "border-wax text-[#ff8a95]" },
};
export const KIND_LABEL = { flow: "Flow", quest: "Quest", decision: "Decision" } as const;
