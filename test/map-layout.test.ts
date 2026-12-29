// The map's top-down layout (step 21.5): flows above their quests, a dependent quest below the one it waits for, decisions below.
import { describe, expect, it } from "vitest";
import { layoutMap } from "../components/map-layout";
import type { LiveItem, MapLink } from "../src/store/map-types";

const item = (id: number, kind: LiveItem["kind"]): LiveItem => ({
  id, project: "p", kind, title: `${kind} ${id}`, why: "w", details: "", acceptance: null, status: "draft", quest_id: null,
  check_note: null, checked_at: null, created_at: "", updated_at: "", live: "draft", quest_status: null,
});
const link = (from_id: number, to_id: number, kind: MapLink["kind"]): MapLink => ({ from_id, to_id, kind, status: "draft", created_at: "" });

describe("layoutMap", () => {
  it("puts flows on top, then quests (dependents lower), then decisions; edges point down the page", () => {
    const items = [item(1, "flow"), item(2, "quest"), item(3, "quest"), item(4, "decision")];
    const links = [link(2, 1, "serves"), link(3, 1, "serves"), link(3, 2, "depends_on"), link(3, 4, "uses")];
    const { nodes, edges } = layoutMap(items, links);
    const y = new Map(nodes.map((n) => [n.id, n.y]));
    expect(y.get(1)!).toBeLessThan(y.get(2)!);
    expect(y.get(2)!).toBeLessThan(y.get(3)!);
    expect(y.get(3)!).toBeLessThan(y.get(4)!);
    expect(edges).toEqual(expect.arrayContaining([{ from: 1, to: 2, kind: "serves" }, { from: 2, to: 3, kind: "depends_on" }, { from: 3, to: 4, kind: "uses" }]));
  });

  it("keeps every flow in the top row, even one whose only quest comes late", () => {
    const items = [item(1, "flow"), item(2, "quest"), item(3, "quest"), item(4, "quest"), item(5, "flow")];
    const links = [link(2, 1, "serves"), link(3, 1, "serves"), link(3, 2, "depends_on"), link(4, 3, "depends_on"), link(4, 5, "serves")];
    const y = new Map(layoutMap(items, links).nodes.map((n) => [n.id, n.y]));
    expect(y.get(5)).toBe(y.get(1));
    expect(y.get(1)).toBe(0);
  });

  it("ignores links to items that aren't shown, and lays out unlinked items too", () => {
    const { nodes, edges } = layoutMap([item(1, "flow"), item(2, "quest")], [link(2, 99, "serves")]);
    expect(nodes).toHaveLength(2);
    expect(edges).toEqual([]);
  });
});
