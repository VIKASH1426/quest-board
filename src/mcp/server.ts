// task-board MCP server (stdio). A thin wrapper: validates input with zod, then calls QuestStore.
// stdio = it talks over stdin/stdout of the process that started it. No network port, so nothing
// else on the machine can reach it.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { dbPath } from "../config";
import { openDb } from "../store/db";
import { QuestStore, RuleError } from "../store/store";
import { AGENTS, DIFFICULTIES, EVENT_TYPES, STATUSES } from "../store/types";
import { registerMapTools } from "./map-tools";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = (err: unknown): ToolResult => ({
  content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
  isError: true,
});
/** Run a handler, turning thrown errors into readable tool errors (instead of crashing the server). */
const safe = <A>(fn: (args: A) => unknown) => async (args: A): Promise<ToolResult> => {
  try { return ok(fn(args)); } catch (e) { return fail(e); }
};

const id = z.number().int().positive();

/**
 * @param scopeQuestId When set (the runner sets QUEST_ID), every write is limited to this quest
 *   and its sub-quests, so a brain run can't touch other quests.
 * @param pmProject When set (QUEST_PM_PROJECT, a product-manager run), only the map tools for that project
 *   exist: the PM drafts the map and never touches quests.
 */
export function createServer(store: QuestStore, scopeQuestId?: number, pmProject?: string): McpServer {
  const server = new McpServer({ name: "task-board", version: "1.0.0" });
  registerMapTools(server, store, { questId: scopeQuestId, pmProject });
  if (pmProject != null) return server;

  const inScope = (questId: number) => {
    if (scopeQuestId == null || questId === scopeQuestId) return;
    if (store.getQuest(questId).parent_id === scopeQuestId) return;
    throw new RuleError(`This run may only change quest ${scopeQuestId} and its sub-quests (not ${questId}).`);
  };

  server.registerTool("list_quests", {
    description: "List quests, optionally filtered by status or parent quest. Ordered by priority (1 = highest).",
    inputSchema: { status: z.enum(STATUSES).optional(), parent_id: id.optional(), limit: z.number().int().min(1).max(200).optional() },
  }, safe((a) => store.listQuests(a)));

  server.registerTool("get_quest", {
    description: "Get one quest with its approvals and its most recent 50 quest-log events.",
    inputSchema: { id },
  }, safe(({ id }) => ({
    quest: store.getQuest(id),
    approvals: store.listApprovals(id),
    recent_events: store.listEvents(id).slice(-50),
  })));

  server.registerTool("create_quest", {
    description: "Create a quest on the Notice Board. In a quest run, new quests become sub-quests of the current quest.",
    inputSchema: {
      title: z.string().min(1).max(200),
      description: z.string().max(20_000).optional(),
      repo_path: z.string().min(3),
      priority: z.number().int().min(1).max(5).optional(),
      difficulty: z.enum(DIFFICULTIES).optional(),
      parent_id: id.optional(),
    },
  }, safe((a) => {
    const parent_id = scopeQuestId ?? a.parent_id;
    if (scopeQuestId != null && a.parent_id != null && a.parent_id !== scopeQuestId) {
      throw new RuleError(`Sub-quests must belong to quest ${scopeQuestId}.`);
    }
    return store.createQuest({ ...a, parent_id }, "brain");
  }));

  server.registerTool("update_quest", {
    description: "Update a quest's title, description, priority, difficulty, plan or status. Status changes must follow the allowed transitions.",
    inputSchema: {
      id,
      title: z.string().min(1).max(200).optional(),
      description: z.string().max(20_000).optional(),
      priority: z.number().int().min(1).max(5).optional(),
      difficulty: z.enum(DIFFICULTIES).optional(),
      plan: z.string().max(50_000).optional(),
      status: z.enum(STATUSES).optional(),
    },
  }, safe(({ id, ...patch }) => {
    inScope(id);
    if (patch.status === "completed") throw new RuleError("Only Vikash marks a quest completed (by merging).");
    return store.updateQuest(id, patch, "brain");
  }));

  server.registerTool("assign_quest", {
    description: "Record which party member is working on the quest (logs a 'delegate' event). Call it when you delegate.",
    inputSchema: { id, agent: z.enum(AGENTS), note: z.string().max(2_000) },
  // In a runner run (scoped), the runner already logs the real delegation from the stream: don't log twice.
  }, safe(({ id, agent, note }) => { inScope(id); return store.assignQuest(id, agent, note, "brain", scopeQuestId == null); }));

  server.registerTool("add_log", {
    description: "Add an entry to the quest log. Secrets are masked automatically.",
    inputSchema: {
      quest_id: id,
      agent: z.string().min(1).max(50),
      type: z.enum(EVENT_TYPES),
      summary: z.string().min(1).max(5_000),
      cost_usd_est: z.number().min(0).optional(),
      duration_ms: z.number().int().min(0).optional(),
    },
  }, safe(({ quest_id, ...e }) => { inScope(quest_id); return store.addEvent(quest_id, e); }));

  server.registerTool("request_approval", {
    description:
      "Ask Vikash for approval. kind='plan' for your plan (details = the full plan). kind='action' for a risky action " +
      "(details = why; allowed_tool_rule = the exact rule, e.g. 'Bash(npm install zod)', no wildcards). " +
      "The quest moves to 'Awaiting your seal'. After calling this, END YOUR TURN. You will be resumed with the decision.",
    inputSchema: {
      quest_id: id,
      kind: z.enum(["plan", "action"]),
      details: z.string().min(1).max(50_000),
      allowed_tool_rule: z.string().max(500).optional(),
    },
  }, safe(({ quest_id, kind, details, allowed_tool_rule }) => {
    inScope(quest_id);
    return store.requestApproval(quest_id, kind, details, allowed_tool_rule);
  }));

  server.registerTool("complete_quest", {
    description:
      "Submit your final QUEST REPORT. outcome='passed' when tests pass and the reviewer approves (Trial complete, " +
      "Vikash merges). outcome='needs_attention' when something is left for Vikash (sends it to Awaiting your seal).",
    inputSchema: { id, report: z.string().min(1).max(50_000), outcome: z.enum(["passed", "needs_attention"]) },
  }, safe(({ id, report, outcome }) => { inScope(id); return store.completeQuest(id, report, outcome); }));

  return server;
}

async function main() {
  const scope = process.env.QUEST_ID ? Number(process.env.QUEST_ID) : undefined;
  const pmProject = process.env.QUEST_PM_PROJECT || undefined;
  const store = new QuestStore(openDb(dbPath()));
  const server = createServer(store, scope, pmProject);
  await server.connect(new StdioServerTransport());
  // Never console.log here: stdout carries the MCP protocol. Diagnostics go to stderr.
  console.error(`task-board MCP ready (db: ${dbPath()}${scope ? `, scoped to quest ${scope}` : ""}${pmProject ? `, PM map of ${pmProject}` : ""})`);
}

// Only start when run directly (not when imported by tests).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
