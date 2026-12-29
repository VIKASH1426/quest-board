// Project memory (step 16.2): the brain's report ends with 1-2 lessons; the runner appends them to the
// project's docs/plan.md → Learnings, so they land in the quest commit and Vikash reviews them in the diff.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { maskSecrets } from "../store/mask";

export const MAX_LESSONS = 2;

/** "lessons:" followed by "- ..." lines in the QUEST REPORT. "none" and empty bullets are dropped. */
export function parseLessons(report: string | null): string[] {
  if (!report) return [];
  const m = /^lessons:\s*$([\s\S]*)/im.exec(report);
  if (!m) return [];
  const out: string[] = [];
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim()) { if (out.length) break; continue; }
    const b = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!b) break; // the list ended
    const text = b[1].replace(/\s+/g, " ").trim().replace(/^`|`$/g, "");
    if (!text || /^(none|n\/a|nothing)\.?$/i.test(text) || /^<.*>$/.test(text)) continue;
    out.push(maskSecrets(text.slice(0, 300)));
    if (out.length >= MAX_LESSONS) break;
  }
  return out;
}

/**
 * Append lessons to <worktree>/docs/plan.md under "## Learnings" (added at the end if missing).
 * Skips lessons already there. Does nothing if the project has no docs/plan.md. Returns what was added.
 */
export function appendLessons(worktree: string, questId: number, lessons: string[]): string[] {
  const file = path.join(worktree, "docs", "plan.md");
  if (!lessons.length || !existsSync(/*turbopackIgnore: true*/ file)) return [];
  let text = readFileSync(/*turbopackIgnore: true*/ file, "utf8");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const fresh = lessons.filter((l) => !text.includes(l));
  if (!fresh.length) return [];
  const lines = fresh.map((l) => `- ${l} (quest #${questId})`);
  const heading = /^##\s+Learnings\s*$/im.exec(text);
  if (!heading) {
    text = text.replace(/\s*$/, "") + `${nl}${nl}## Learnings${nl}${lines.join(nl)}${nl}`;
  } else {
    // Insert at the end of the Learnings section (before the next "## " heading, or at the end of the file).
    const after = heading.index + heading[0].length;
    const next = /^##\s+/m.exec(text.slice(after));
    const end = next ? after + next.index : text.length;
    const section = text.slice(0, end).replace(/\s*$/, "");
    text = section + nl + lines.join(nl) + nl + (next ? nl + text.slice(end) : "");
  }
  writeFileSync(/*turbopackIgnore: true*/ file, text);
  return fresh;
}
