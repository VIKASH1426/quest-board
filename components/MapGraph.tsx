"use client";
// The interactive project map (step 21.5): React Flow draws it, dagre lays it out top-down.
// Read-only on purpose: the PM drafts the map in the chat and Vikash approves it, so nothing is dragged or wired here.
import "@xyflow/react/dist/style.css";
import { Background, Controls, type Edge, Handle, MarkerType, type Node, type NodeProps, Position, ReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { type LiveItem, type MapLink, refOf } from "@/src/store/map-types";
import { KIND_LABEL, layoutMap, NODE_H, NODE_W, STATUS_LOOK } from "./map-layout";

type ItemNode = Node<{ item: LiveItem; selected: boolean; flagged: boolean; onSelect: (id: number) => void }, "item">;

const KIND_EDGE: Record<LiveItem["kind"], string> = { flow: "border-l-candle", quest: "border-l-knight", decision: "border-l-scout" };

function ItemBox({ data }: NodeProps<ItemNode>) {
  const { item, selected, flagged, onSelect } = data;
  const look = STATUS_LOOK[item.live];
  return (
    <>
      <Handle type="target" position={Position.Top} className="!border-0 !bg-transparent" />
      {/* "nodrag": a click here selects the item instead of starting a pan. A real button, so the keyboard works too. */}
      <button type="button" onClick={() => onSelect(item.id)} aria-pressed={selected}
        aria-label={`${KIND_LABEL[item.kind]} ${refOf(item)}: ${item.title}. ${look.label}.${flagged ? " Flagged by the brain." : ""}`}
        style={{ width: NODE_W, height: NODE_H }}
        className={`nodrag flex flex-col overflow-hidden rounded-md border border-l-4 bg-hall px-2.5 py-1.5 text-left ${KIND_EDGE[item.kind]} ${look.cls.replace(/text-\S+/g, "")} ${selected ? "ring-2 ring-candle" : ""}`}>
        <span className="flex items-center justify-between gap-2 text-[0.7rem] text-dim">
          <span>{flagged && <span className="text-[#ff8a95]">⚑ </span>}{KIND_LABEL[item.kind]} {refOf(item)}{item.quest_id ? ` · #${item.quest_id}` : ""}</span>
          <span className={look.cls.split(" ").filter((c) => c.startsWith("text-")).join(" ")}>{look.label}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-parchment">{item.title}</span>
      </button>
      <Handle type="source" position={Position.Bottom} className="!border-0 !bg-transparent" />
    </>
  );
}

const nodeTypes = { item: ItemBox };
const EDGE_STYLE: Record<MapLink["kind"], { stroke: string; dash?: string }> = {
  serves: { stroke: "#e6a94b" },
  depends_on: { stroke: "#a389ff", dash: "6 4" },
  uses: { stroke: "#3cc4b4", dash: "2 4" },
};

export function MapGraph({ items, links, selected, flagged, onSelect }: {
  items: LiveItem[]; links: MapLink[]; selected: number | null; flagged: Set<number>; onSelect: (id: number) => void;
}) {
  const { nodes, edges, height } = useMemo(() => {
    const laid = layoutMap(items, links);
    const byId = new Map(items.map((i) => [i.id, i]));
    return {
      // Sized to the graph (within limits), so fitView doesn't shrink a tall map until the text is unreadable.
      height: Math.min(780, Math.max(300, Math.max(0, ...laid.nodes.map((n) => n.y)) + NODE_H + 70)),
      nodes: laid.nodes.map((n): ItemNode => ({
        id: String(n.id), type: "item", position: { x: n.x, y: n.y }, draggable: false, connectable: false,
        data: { item: byId.get(n.id)!, selected: selected === n.id, flagged: flagged.has(n.id), onSelect },
      })),
      edges: laid.edges.map((e): Edge => ({
        id: `${e.kind}-${e.from}-${e.to}`, source: String(e.from), target: String(e.to),
        style: { stroke: EDGE_STYLE[e.kind].stroke, strokeDasharray: EDGE_STYLE[e.kind].dash, strokeWidth: 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_STYLE[e.kind].stroke },
      })),
    };
  }, [items, links, selected, flagged, onSelect]);

  return (
    // React Flow 13 has no colorMode prop: its dark theme is a "dark" class on a parent element.
    <div className="dark overflow-hidden rounded-md border border-stone bg-night/70" style={{ height }}>
      {/* onNodeClick also gives the nodes pointer events: without it (not selectable, not draggable) React Flow lets
          clicks fall through to the pane, so a box couldn't be clicked (found with a real browser click). */}
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1 }} minZoom={0.3}
        onNodeClick={(_, n) => onSelect(Number(n.id))}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} proOptions={{ hideAttribution: true }}>
        <Background color="#2c3557" gap={24} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

/** The legend under the graph: what the lines mean. */
export function MapLegend() {
  return (
    <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-dim">
      <span><span aria-hidden className="mr-1 inline-block w-5 border-t-2 border-candle align-middle" />flow → quest that serves it</span>
      <span><span aria-hidden className="mr-1 inline-block w-5 border-t-2 border-dashed border-knight align-middle" />do first → then this</span>
      <span><span aria-hidden className="mr-1 inline-block w-5 border-t-2 border-dotted border-scout align-middle" />quest → decision it uses</span>
    </p>
  );
}
