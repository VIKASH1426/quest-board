// One PM chat turn (step 21.4): Vikash's message → a `claude -p --resume` run in the project's folder →
// the reply streamed piece by piece → saved in pm_messages with its est. cost.
// The Next server calls this from POST /api/pm; tests call it with the fake claude.
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { normalizeRepoPath } from "../config";
import { claudeCommand, killTree } from "../runner/process";
import { readState } from "../runner/state";
import { StreamParser } from "../runner/stream";
import { dailyBudget, localDay, localDayStart, usd } from "../store/budget";
import { ProjectMap, type PmMessage } from "../store/map";
import { type QuestStore, RuleError } from "../store/store";
import { PM_CAPS, pmArgs, pmTurnBudget, writePmRunFiles } from "./args";

export type ChatEvent =
  | { t: "delta"; text: string }
  | { t: "activity"; text: string }
  | { t: "map" }
  | { t: "done"; message: PmMessage }
  | { t: "error"; error: string };

/** One PM reply at a time per project (kept on globalThis so dev hot-reloads share it). */
const g = globalThis as { __pmRunning?: Set<string> };
const running = (g.__pmRunning ??= new Set<string>());
export const pmIsRunning = (project: string) => running.has(normalizeRepoPath(project));

/** The prompt cache lives 1 hour (13.8): after that, the next reply re-reads the whole conversation. */
export const CACHE_MS = 60 * 60_000;
export const MAX_MESSAGE = 8000;

export interface ChatStatus { running: boolean; idleOverHour: boolean; lastActivity: string | null; hasSession: boolean; turnBudget: number }
export function chatStatus(map: ProjectMap, project: string): ChatStatus {
  const s = map.session(project);
  const idle = !!s.session_id && !!s.last_activity && Date.now() - Date.parse(s.last_activity) > CACHE_MS;
  return { running: pmIsRunning(project), idleOverHour: idle, lastActivity: s.last_activity, hasSession: !!s.session_id, turnBudget: pmTurnBudget() };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** What the PM is doing, in plain words, for the "thinking" line. File names only, never paths. */
function activity(name: string, input: Record<string, unknown> = {}): string {
  const file = typeof input.file_path === "string" ? path.basename(input.file_path) : null;
  if (name === "Read") return file ? `reading ${file}` : "reading the project";
  if (name === "Grep" || name === "Glob") return "searching the project";
  if (name.startsWith("mcp__task-board__map_")) return name === "mcp__task-board__map_get" ? "looking at the map" : "drafting the map";
  return name === "ToolSearch" ? "getting its tools ready" : `using ${name}`;
}

/** The prompt for this turn: board updates since the PM last spoke, a recap when starting fresh, then Vikash's words. */
function turnPrompt(map: ProjectMap, store: QuestStore, project: string, text: string, fresh: boolean): string {
  const msgs = map.messages(project);
  const lastPm = [...msgs].reverse().find((m) => m.role === "pm")?.id ?? 0;
  const updates = msgs.filter((m) => m.id > lastPm && (m.role === "note" || m.role === "flag" || m.role === "check"));
  const parts: string[] = [];
  if (fresh) {
    parts.push(`Project folder: ${project}`);
    const founded = store.listProjects().find((p) => normalizeRepoPath(p.path) === normalizeRepoPath(project));
    if (founded) parts.push(`Vikash founded it on the Quest Board as "${founded.name}". His answers then:\nWhat it does: ${founded.what}\nWho it's for: ${founded.who}\nWhat "done" looks like: ${founded.done}`);
    // Starting a new session with earlier messages (the old session was lost): give the PM the gist.
    const earlier = msgs.filter((m) => m.role === "vikash" || m.role === "pm").slice(-12);
    if (earlier.length) parts.push("Your earlier conversation with Vikash (your session was restarted, so here's the recent part):\n" +
      earlier.map((m) => `${m.role === "pm" ? "You" : "Vikash"}: ${clip(m.text, 1500)}`).join("\n\n"));
    parts.push("Read map_get first: the current map is the source of truth.");
  }
  if (updates.length) parts.push("Board updates since your last reply:\n" + updates.map((m) => `- [${m.role}] ${clip(m.text, 2000)}`).join("\n"));
  parts.push(`Vikash says:\n${text}`);
  return parts.join("\n\n");
}

interface RunOutcome { text: string; sessionId: string | null; costUsd: number | null; subtype: string | null; exitCode: number | null; killed: boolean; stderr: string; gotResult: boolean }

function runOnce(project: string, prompt: string, resume: string | null, emit: (e: ChatEvent) => void): Promise<RunOutcome> {
  const { mcpConfig } = writePmRunFiles(project, "chat");
  const args = pmArgs({ kind: "chat", mcpConfig, resumeSessionId: resume, maxBudgetUsd: pmTurnBudget() });
  const { cmd, pre } = claudeCommand();
  const child = spawn(cmd, [...pre, ...args], { cwd: project, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const parser = new StreamParser();
  let text = "";
  let stderr = "";
  let killed = false;
  let gotResult = false;
  const mapCalls = new Set<string>();
  const timer = setTimeout(() => { killed = true; killTree(child.pid); }, PM_CAPS.chat.timeoutMs);

  createInterface({ input: child.stdout }).on("line", (line) => {
    parser.feed(line); // session id, cost (this turn's share), subtype
    let m: Record<string, any>;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === "result") gotResult = true;
    if (m.type === "stream_event") {
      const e = m.event ?? {};
      // A new text block after earlier text (e.g. after reading files): keep the pieces apart.
      if (e.type === "content_block_start" && e.content_block?.type === "text" && text) { text += "\n\n"; emit({ t: "delta", text: "\n\n" }); }
      if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && typeof e.delta.text === "string") {
        text += e.delta.text;
        emit({ t: "delta", text: e.delta.text });
      }
    }
    if (m.type === "assistant") {
      for (const c of m.message?.content ?? []) {
        if (c.type !== "tool_use") continue;
        emit({ t: "activity", text: activity(c.name, c.input) });
        if (String(c.name).startsWith("mcp__task-board__map_") && c.name !== "mcp__task-board__map_get") mapCalls.add(c.id);
      }
      // The fake claude (and any stream without partial messages) sends whole text blocks only.
      if (!text) for (const c of m.message?.content ?? []) if (c.type === "text" && c.text) text += c.text;
    }
    // A map tool's result came back: its change is in the database now, so the page can redraw the map.
    if (m.type === "user") for (const c of m.message?.content ?? []) if (c.type === "tool_result" && mapCalls.has(c.tool_use_id)) emit({ t: "map" });
  });
  child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-2000); });
  child.stdin.end(prompt);

  return new Promise((resolve) => {
    child.on("error", (err) => { stderr += String(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const s = parser.summary;
      if (mapCalls.size) emit({ t: "map" }); // once more at the end, in case a result line was missed
      resolve({ text: text.trim() || (s.finalText ?? "").trim(), sessionId: s.sessionId, costUsd: s.costUsdEst, subtype: s.subtype, exitCode: code, killed, stderr, gotResult });
    });
  });
}

/**
 * Run one PM turn. Throws RuleError (nothing saved, nothing spent) when it can't start: repo not allowed,
 * empty or huge message, a reply already running, or today's budget used up.
 */
export async function pmTurn(store: QuestStore, projectIn: string, textIn: string, emit: (e: ChatEvent) => void): Promise<PmMessage> {
  const map = new ProjectMap(store);
  const project = map.project(projectIn);
  const text = textIn.trim();
  if (!text) throw new RuleError("Write a message first.");
  if (text.length > MAX_MESSAGE) throw new RuleError(`Keep a message under ${MAX_MESSAGE} characters.`);
  const key = normalizeRepoPath(project);
  if (running.has(key)) throw new RuleError("The PM is still answering. Wait for the reply.");
  const spent = store.spentSince(localDayStart());
  if (spent >= dailyBudget() && readState().dailyOverride !== localDay()) {
    throw new RuleError(`Today's budget is used up (est. ${usd(spent)} of ${usd(dailyBudget())}). Press "Resume now" on the board to keep going today.`);
  }

  running.add(key);
  try {
    const session = map.session(project);
    const prompt = turnPrompt(map, store, project, text, !session.session_id);
    map.addMessage(project, "vikash", text);
    let out: RunOutcome;
    try {
      out = await runOnce(project, prompt, session.session_id, emit);
    } catch (e) {
      // Couldn't even start the run: say so under Vikash's message instead of leaving it unanswered.
      map.addMessage(project, "note", `The PM couldn't start: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
    if (session.session_id && !out.gotResult && !out.killed) {
      // The saved session is gone (cleaned up, or another PC): start a fresh one with a recap instead of failing.
      emit({ t: "activity", text: "starting a fresh session (the old one couldn't be resumed)" });
      map.clearSession(project);
      out = await runOnce(project, turnPrompt(map, store, project, text, true), null, emit);
    }
    map.touchSession(project, out.sessionId);
    const note = out.killed ? `(The reply took longer than ${PM_CAPS.chat.timeoutMs / 60_000} min and was stopped.)`
      : out.subtype === "error_max_budget_usd" ? `(Stopped at the ${usd(pmTurnBudget())} per-reply budget. Ask it to continue, or raise QUEST_BUDGET_PM_TURN.)`
      : out.subtype === "error_max_turns" ? `(Stopped after ${PM_CAPS.chat.maxTurns} steps. Ask it to continue.)`
      : !out.gotResult ? `(The PM run failed: ${out.stderr.trim().slice(0, 300) || `exit ${out.exitCode}`})` : "";
    const reply = [out.text, note].filter(Boolean).join("\n\n") || "(No reply.)";
    const message = map.addMessage(project, out.gotResult || out.text ? "pm" : "note", reply, out.costUsd);
    emit({ t: "done", message });
    return message;
  } finally {
    running.delete(key);
  }
}
