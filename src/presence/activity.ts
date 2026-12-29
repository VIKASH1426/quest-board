// Cleans quest-log events before they leave the server, and turns them into plain-language activity.
// Privacy rules (Legion design A6): file NAMES only (never paths or contents), commands cut to a few
// words, and every string through the existing maskSecrets(). Browser-safe (mask.ts has no imports).
// cleanEvent is idempotent, so the server and the reducer can both run it.
import { maskSecrets } from "../store/mask";
import type { Activity, PresenceEvent } from "./types";

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Any token containing a slash or backslash becomes its last segment: C:\a\b\main.ts → main.ts. */
export function stripPaths(s: string): string {
  return s.replace(/[^\s"'`()[\]{}<>,;]*[\\/][^\s"'`()[\]{}<>,;]*/g, (tok) => {
    const parts = tok.split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : tok;
  });
}

const safe = (s: string, n: number) => clip(maskSecrets(stripPaths(s.split(/\r?\n/)[0].trim())), n);

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS"]);
const TEST_CMD = /(^|\s|&&\s*)(npm (run )?test|npx (--no )?vitest|vitest|jest|npx jest|pytest|python -m pytest|go test|cargo test)\b/;

/** "cd "C:\x" && npx vitest run 2>&1" → "npx vitest run". */
function shortCommand(cmd: string): string {
  const c = cmd.split(/\r?\n/)[0].replace(/^\s*cd\s+("[^"]*"|'[^']*'|\S+)\s*&&\s*/, "").replace(/\s+\d?>&?\S*/g, "");
  return c.trim().split(/\s+/).slice(0, 3).join(" ");
}

/** Clean one tool_call summary ("Name arg…"). */
function cleanToolCall(summary: string): string {
  const m = /^(\S+)\s*([\s\S]*)$/.exec(summary.trim());
  if (!m) return "tool";
  const [, name, arg] = m;
  if (FILE_TOOLS.has(name) || name === "Read") return arg ? `${name} ${safe(arg, 60)}` : name;
  if (READ_TOOLS.has(name)) return name;
  if (name === "Bash") return `Bash ${safe(shortCommand(arg), 60)}`;
  return clip(maskSecrets(name), 60); // other tools: name only (args may be URLs, queries, contents)
}

/** Subagent results carry the whole report: keep only the status and a known verdict line. */
function cleanResult(summary: string): string {
  const status = /^(\w+)\b/.exec(summary)?.[1] ?? "done";
  const pass = /RESULT:\s*(PASS|FAIL)/i.exec(summary);
  const verdict = /VERDICT:\s*([A-Z_ ]+?)(\s*$|\s*\n|\s*[-.(])/i.exec(summary);
  if (pass) return `${status}: RESULT: ${pass[1].toUpperCase()}`;
  if (verdict) return `${status}: VERDICT: ${verdict[1].trim().toUpperCase()}`;
  return status;
}

/** Clean an event for the room. Returns null for lines the room doesn't use (cost bookkeeping, plan text). */
export function cleanEvent(e: PresenceEvent): PresenceEvent | null {
  const s = e.summary ?? "";
  let summary: string;
  if (s.startsWith("est. cost: ")) return null;
  switch (e.type) {
    case "tool_call": summary = cleanToolCall(s); break;
    case "delegate": {
      const m = /^→\s*([^:]+):\s*([\s\S]*)$/.exec(s);
      summary = m ? `→ ${m[1].trim()}: ${safe(m[2], 80)}` : safe(s, 80);
      break;
    }
    case "result":
      if (e.agent === "brain" || e.agent === "runner" || e.agent === "vikash") summary = safe(s, 100);
      else summary = cleanResult(s);
      break;
    case "plan": summary = "Plan written"; break;
    default: summary = safe(s, 120);
  }
  return { id: e.id, quest_id: e.quest_id, ts: e.ts, agent: e.agent, type: e.type, summary };
}

/** Plain-language activity for a cleaned tool_call summary (bubble text + icon). */
export function activityFor(summary: string): Activity {
  const m = /^(\S+)\s*(.*)$/.exec(summary.trim());
  const name = m?.[1] ?? "tool";
  const arg = m?.[2] ?? "";
  if (FILE_TOOLS.has(name)) return { icon: "edit", text: arg ? `editing ${arg}` : "editing" };
  if (READ_TOOLS.has(name)) return { icon: "read", text: "reading the code" };
  if (name === "Bash") return TEST_CMD.test(arg) ? { icon: "test", text: "running tests" } : { icon: "run", text: `running ${arg || "a command"}` };
  return { icon: "tool", text: name };
}

/** Bubble for a finished subagent, from its cleaned result. */
export function doneBubble(summary: string): string {
  if (/RESULT: PASS/.test(summary)) return "all green";
  if (/RESULT: FAIL/.test(summary)) return "found failures";
  if (/VERDICT: APPROVE/.test(summary)) return "looks good";
  if (/VERDICT:/.test(summary)) return "changes needed";
  return "done";
}

/** "C:\Users\me\Projects\fitness-app" → "fitness-app". */
export function projectName(repoPath: string): string {
  const parts = repoPath.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? repoPath;
}
