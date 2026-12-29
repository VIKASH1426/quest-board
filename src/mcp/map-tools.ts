// Project map tools on the task-board MCP server (step 21.3). Thin: zod checks the shape, ProjectMap holds the rules.
//
// Who gets what (decided by how the server is started):
// - A PM run (QUEST_PM_PROJECT set): the map tools for that one project, all writes drafts. No quest tools.
// - A brain run (QUEST_ID set): map_get and map_flag only. The brain delivers the map but can't change it.
// - Interactive use (neither): everything.
// Approving the map is not a tool: only Vikash approves, in the UI.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type MapView, ProjectMap, refOf, sameProject } from "../store/map";
import { MAP_LINK_KINDS } from "../store/map-types";
import { RuleError, type QuestStore } from "../store/store";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const safe = <A>(fn: (args: A) => unknown) => async (args: A): Promise<ToolResult> => {
  try { return { content: [{ type: "text", text: JSON.stringify(fn(args), null, 2) }] }; } catch (e) {
    return { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
  }
};

const id = z.number().int().positive();
const ids = z.array(id).max(30).optional();
const title = z.string().min(1).max(200);
const why = z.string().min(1).max(2_000).describe("Why this item exists, in one or two plain sentences. Required.");
const details = z.string().max(10_000).optional();

/** The map as the PM reads it: compact, with refs (F3, Q7, D2) and live status. */
export function mapForModel(v: MapView) {
  const ref = new Map(v.items.map((i) => [i.id, refOf(i)]));
  return {
    project: v.project,
    drafts_waiting_for_vikash: v.drafts,
    items: v.items.map((i) => ({
      id: i.id, ref: refOf(i), kind: i.kind, title: i.title, why: i.why, ...(i.details ? { details: i.details } : {}),
      ...(i.acceptance ? { acceptance: i.acceptance } : {}), status: i.live,
      ...(i.quest_id ? { quest: `#${i.quest_id} (${i.quest_status})` } : {}), ...(i.check_note ? { last_check: i.check_note } : {}),
    })),
    links: v.links.map((l) => `${ref.get(l.from_id)} ${l.kind} ${ref.get(l.to_id)}${l.status === "draft" ? " (draft)" : ""}`),
    next_quest: v.next,
  };
}

export function registerMapTools(server: McpServer, store: QuestStore, scope: { questId?: number; pmProject?: string }) {
  const map = new ProjectMap(store);
  const brainRun = scope.questId != null;
  const pmRun = scope.pmProject != null;

  /** The project a call may touch: the PM's project, the brain's quest's repo, or (interactive) the one given. */
  const projectFor = (given?: string): string => {
    const fixed = scope.pmProject ?? (brainRun ? store.getQuest(scope.questId!).repo_path : undefined);
    if (fixed && given && !sameProject(fixed, given)) throw new RuleError(`This run may only use the map of ${fixed}.`);
    const p = fixed ?? given;
    if (!p) throw new RuleError("Say which project (repo path).");
    return map.project(p);
  };
  /** An item id the call may touch (same project). */
  const own = (itemId: number) => { const i = map.item(itemId); projectFor(i.project); return i; };
  const project = z.string().min(3).optional().describe("Repo path. Leave out in a PM or quest run: it's fixed for you.");

  server.registerTool("map_get", {
    description: "Read the project map: flows (what a person does), quests (work, each with a why), decisions, links, live status, and the next quest by the map.",
    inputSchema: { project },
  }, safe(({ project }) => mapForModel(map.view(projectFor(project)))));

  if (!pmRun) {
    server.registerTool("map_flag", {
      description: "Flag that the project map is wrong or impossible for this quest (you can't change the map). It goes to the product manager and Vikash. Then continue within the map, or stop with complete_quest(needs_attention).",
      inputSchema: { quest_id: id, text: z.string().min(1).max(2_000) },
    }, safe(({ quest_id, text }) => {
      if (brainRun && quest_id !== scope.questId) throw new RuleError(`This run may only flag quest ${scope.questId}.`);
      return map.flag(quest_id, text);
    }));
  }
  if (brainRun) return; // the brain delivers the map; it doesn't draft it

  server.registerTool("map_add_flow", {
    description: "Draft a flow: what a person does, step by step. Give it an acceptance check: how we'll know it works, with concrete inputs and expected results.",
    inputSchema: { project, title, why, details: details.describe("The steps the person takes."), acceptance: z.string().max(4_000).optional() },
  }, safe(({ project, ...i }) => map.addItem(projectFor(project), { kind: "flow", ...i })));

  server.registerTool("map_add_quest", {
    description: "Draft a quest (a piece of work small enough for one quest). It must serve at least one flow before the map can be approved. Optionally link it now.",
    inputSchema: {
      project, title, why, details,
      serves: ids.describe("Flow ids this quest serves."), uses: ids.describe("Decision ids it relies on."), depends_on: ids.describe("Quest ids that must be done first."),
    },
  }, safe(({ project, serves, uses, depends_on, ...i }) => {
    const p = projectFor(project);
    // Check the targets before adding, so a bad id doesn't leave a half-linked draft behind.
    for (const t of [...(serves ?? []), ...(uses ?? []), ...(depends_on ?? [])]) own(t);
    return store.db.transaction(() => {
      const q = map.addItem(p, { kind: "quest", ...i });
      for (const t of serves ?? []) map.link(q.id, t, "serves");
      for (const t of uses ?? []) map.link(q.id, t, "uses");
      for (const t of depends_on ?? []) map.link(q.id, t, "depends_on");
      return q;
    })();
  }));

  server.registerTool("map_add_decision", {
    description: "Draft a decision: a choice made for the project (a library, a rule, a trade-off) and why.",
    inputSchema: { project, title, why, details },
  }, safe(({ project, ...i }) => map.addItem(projectFor(project), { kind: "decision", ...i })));

  server.registerTool("map_update_item", {
    description: "Change a map item's title, why, details or acceptance check. It becomes a draft again until Vikash approves. Quests already on the board can't be changed.",
    inputSchema: { id, title: title.optional(), why: why.optional(), details, acceptance: z.string().max(4_000).optional() },
  }, safe(({ id, ...patch }) => { own(id); return map.updateItem(id, patch); }));

  server.registerTool("map_link", {
    description: "Link two items: serves (quest → flow), uses (quest → decision), depends_on (quest → quest that must be done first).",
    inputSchema: { from_id: id, to_id: id, kind: z.enum(MAP_LINK_KINDS) },
  }, safe(({ from_id, to_id, kind }) => { own(from_id); own(to_id); return map.link(from_id, to_id, kind); }));

  server.registerTool("map_unlink", {
    description: "Remove a draft link.",
    inputSchema: { from_id: id, to_id: id, kind: z.enum(MAP_LINK_KINDS) },
  }, safe(({ from_id, to_id, kind }) => { own(from_id); map.unlink(from_id, to_id, kind); return { unlinked: true }; }));

  server.registerTool("map_remove_item", {
    description: "Remove a draft item that was never approved. Approved items and quests on the board can only be removed by Vikash.",
    inputSchema: { id },
  }, safe(({ id }) => { own(id); return map.removeItem(id).note; }));

  // PM checks (step 21.7): the verdict per flow, and a fix proposal when a flow is broken.
  server.registerTool("map_check_result", {
    description: "Record your check of one flow: works (every acceptance check passed), broken (say exactly what you saw), or unknown (you couldn't check, and why).",
    inputSchema: { flow_id: id, result: z.enum(["works", "broken", "unknown"]), note: z.string().min(1).max(2_000) },
  }, safe(({ flow_id, result, note }) => { own(flow_id); return map.recordCheckResult(flow_id, result, note); }));

  server.registerTool("map_propose_fix", {
    description: "Propose a fix quest for a broken flow. It's a draft that serves the flow; Vikash approves it before it's posted. Never fix anything yourself.",
    inputSchema: { flow_id: id, title, why, details },
  }, safe(({ flow_id, ...i }) => { own(flow_id); return map.proposeFix(flow_id, i); }));
}
