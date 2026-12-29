// Docs export (step 21.8): the approved project map, written into the project's own docs/ so the folder explains
// itself. Code, not an agent: the map is already structured, so this is exact, repeatable and free.
// It never writes to main: the files are committed on a quest branch that waits in the Trial for Vikash's merge.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { commitAll, ensureWorktree, baseBranch } from "../runner/worktree";
import { type LiveItem, type MapLink, ProjectMap, refOf } from "../store/map";
import type { QuestStore } from "../store/store";
import type { Quest } from "../store/types";

export const START = "<!-- project-map:start (written by Quest Board from the approved project map; edits inside this block are replaced on the next export) -->";
export const END = "<!-- project-map:end -->";
export const EXPORT_TITLE = "Update the project docs from the map";

const STATUS_WORD: Record<LiveItem["live"], string> = { draft: "draft", approved: "to do", done: "done", checked_ok: "✔ works", checked_fail: "✘ broken" };
const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, " ").trim();
/** Mermaid labels: no double quotes or brackets that would end the label. */
const label = (s: string) => oneLine(s).replace(/"/g, "#quot;").replace(/[[\]{}]/g, " ");

/** The three sections, from the approved part of the map only (drafts aren't decisions yet). */
export function renderMapDocs(items: LiveItem[], links: MapLink[], day: string): { usecase: string; plan: string; architecture: string } {
  const ok = items.filter((i) => i.status !== "draft");
  const ids = new Set(ok.map((i) => i.id));
  const ls = links.filter((l) => l.status === "approved" && ids.has(l.from_id) && ids.has(l.to_id));
  const byId = new Map(ok.map((i) => [i.id, i]));
  const flows = ok.filter((i) => i.kind === "flow");
  const decisions = ok.filter((i) => i.kind === "decision");
  const serving = (f: LiveItem) => ls.filter((l) => l.kind === "serves" && l.to_id === f.id).map((l) => byId.get(l.from_id)!);
  const deps = (q: LiveItem) => ls.filter((l) => l.kind === "depends_on" && l.from_id === q.id).map((l) => byId.get(l.to_id)!);

  const usecase = [
    "## What people do (flows)", "",
    `From the approved project map, ${day}. Each flow has a check that says how we'll know it works.`, "",
    ...flows.flatMap((f) => [`### ${refOf(f)} ${f.title}`, "", `Why: ${oneLine(f.why)}`, ...(f.details ? ["", f.details.trim()] : []), "", `How we'll know it works: ${oneLine(f.acceptance ?? "(not written)")}`, ""]),
  ];

  const mermaid = [
    "```mermaid", "flowchart TD",
    ...ok.map((i) => `  ${refOf(i)}${i.kind === "decision" ? "{{" : i.kind === "flow" ? "([" : "["}"${label(`${refOf(i)} ${i.title}`)}${i.quest_id ? ` (#${i.quest_id})` : ""} · ${STATUS_WORD[i.live]}"${i.kind === "decision" ? "}}" : i.kind === "flow" ? "])" : "]"}`),
    ...ls.map((l) => {
      const a = byId.get(l.from_id)!; const b = byId.get(l.to_id)!;
      return l.kind === "serves" ? `  ${refOf(b)} --> ${refOf(a)}` : l.kind === "depends_on" ? `  ${refOf(b)} -. then .-> ${refOf(a)}` : `  ${refOf(a)} -.- ${refOf(b)}`;
    }),
    "```",
  ];
  const plan = [
    "## Project map", "",
    `Flows → the quests that build them, from the approved map (${day}). Flows are what a person does; each quest says why it exists.`, "",
    ...flows.flatMap((f) => [
      `### ${refOf(f)} ${f.title}: ${STATUS_WORD[f.live]}`, "",
      `Why: ${oneLine(f.why)}`, "",
      `How we'll know it works: ${oneLine(f.acceptance ?? "(not written)")}`, "",
      ...(f.check_note ? [`Last PM check${f.checked_at ? ` (${f.checked_at.slice(0, 10)})` : ""}: ${oneLine(f.check_note)}`, ""] : []),
      ...serving(f).map((q) => `- [${q.live === "done" ? "x" : q.quest_id ? "~" : " "}] ${refOf(q)} ${q.title}${q.quest_id ? ` (quest #${q.quest_id})` : ""}${deps(q).length ? `, after ${deps(q).map(refOf).join(", ")}` : ""}: ${oneLine(q.why)}`),
      ...(serving(f).length ? [] : ["- (no quests yet)"]), "",
    ]),
    "Legend: [x] merged · [~] posted, in progress · [ ] not posted yet", "",
    ...mermaid, "",
  ];

  const architecture = [
    "## Decisions from the project map", "",
    `Approved with the product manager (${day}).`, "",
    ...(decisions.length ? decisions.map((d) => `- **${refOf(d)} ${oneLine(d.title)}.** ${oneLine(d.why)}${d.details ? ` ${oneLine(d.details)}` : ""}`) : ["- (none yet)"]), "",
  ];
  return { usecase: usecase.join("\n"), plan: plan.join("\n"), architecture: architecture.join("\n") };
}

/**
 * Put `body` between the markers, replacing an earlier export, or append it at the end. Everything outside the
 * markers is left exactly as it was, including CRLF line endings (this PC has core.autocrlf=true).
 */
export function upsertSection(text: string | null, body: string, title: string): string {
  const crlf = !!text && text.includes("\r\n");
  const lf = (s: string) => s.replace(/\r\n/g, "\n");
  const block = `${START}\n${body.trimEnd()}\n${END}`;
  let out: string;
  if (text == null) out = `# ${title}\n\n${block}\n`;
  else {
    const t = lf(text);
    const a = t.indexOf(START.slice(0, 28)); // match the start marker even if its explanation text changes
    const b = t.indexOf(END);
    out = a >= 0 && b > a ? t.slice(0, a) + block + t.slice(b + END.length) : `${t.trimEnd()}\n\n${block}\n`;
  }
  return crlf ? out.replace(/\n/g, "\r\n") : out;
}

const DOCS = [["usecase", "docs/usecase.md", "Use case"], ["plan", "docs/plan.md", "Plan"], ["architecture", "docs/architecture.md", "Architecture"]] as const;

/** What the three files would look like after the export, given their current text (null = missing). */
function exported(current: (rel: string) => string | null, sections: ReturnType<typeof renderMapDocs>) {
  return DOCS.map(([key, rel, title]) => ({ rel, text: upsertSection(current(rel), sections[key], title) }));
}

export type ExportResult = { status: "unchanged" } | { status: "exported"; quest: Quest; reused: boolean };

/**
 * Export the approved map into the project's docs on a quest branch. Reuses the open export quest (still in the
 * Trial, not merged) so repeated exports pile onto one branch. Does nothing when the docs wouldn't change.
 */
export async function exportMapDocs(store: QuestStore, projectIn: string, actor = "pm"): Promise<ExportResult> {
  const map = new ProjectMap(store);
  const project = map.project(projectIn);
  const sections = renderMapDocs(map.liveItems(project), map.links(project), new Date().toLocaleDateString("en-CA"));

  const open = map.session(project).export_quest_id;
  const reuse = open != null ? (() => { try { const q = store.getQuest(open); return q.status === "trial" ? q : null; } catch { return null; } })() : null;

  // Compare with what the branch we'd write on already has (the open export branch, else the base branch).
  const ref = reuse?.branch ?? await baseBranch(project);
  const show = (rel: string) => {
    const r = spawnSync("git", ["show", `${ref}:${rel}`], { cwd: project, encoding: "utf8", windowsHide: true });
    return r.status === 0 ? r.stdout : null;
  };
  const files = exported(show, sections);
  const lf = (s: string | null) => (s ?? "").replace(/\r\n/g, "\n");
  if (files.every((f) => lf(f.text) === lf(show(f.rel)))) return { status: "unchanged" };

  const quest = reuse ?? store.createQuest({
    title: EXPORT_TITLE, repo_path: project, priority: 5,
    description: "Quest Board writes the approved project map into docs/usecase.md, docs/plan.md and docs/architecture.md (marked sections only). " +
      "No agent run: review the Changes tab and merge it.",
  }, actor);
  const wt = await ensureWorktree(project, quest.id, { install: false });
  const local = (rel: string) => { const p = path.join(/*turbopackIgnore: true*/ wt.worktree, rel); return existsSync(/*turbopackIgnore: true*/ p) ? readFileSync(/*turbopackIgnore: true*/ p, "utf8") : null; };
  for (const f of exported(local, sections)) {
    const p = path.join(/*turbopackIgnore: true*/ wt.worktree, f.rel);
    mkdirSync(/*turbopackIgnore: true*/ path.dirname(p), { recursive: true });
    writeFileSync(/*turbopackIgnore: true*/ p, f.text);
  }
  const stat = await commitAll(wt.worktree, `${wt.branch}: docs from the project map`);
  store.updateQuest(quest.id, { worktree_path: wt.worktree, branch: wt.branch }, "runner");
  if (stat) store.addEvent(quest.id, { agent: actor, type: "result", summary: `Docs written from the project map and committed to ${wt.branch}:\n${stat}` });
  if (!reuse) {
    // Straight to "Trial complete, awaiting your merge": there's no plan or agent run to approve, only the diff.
    // One transaction, so the runner never sees it in the War Room.
    store.db.transaction(() => {
      store.updateQuest(quest.id, { status: "war_room" }, "runner");
      store.updateQuest(quest.id, { status: "awaiting_seal" }, "runner");
      store.updateQuest(quest.id, { status: "trial", report: "Docs exported from the approved project map by Quest Board (code, no agent run): marked sections in docs/usecase.md, docs/plan.md and docs/architecture.md. Review the Changes tab, then merge." }, "runner");
    })();
    map.setExportQuest(project, quest.id);
  }
  map.addMessage(project, "note", `The map is written into the project's docs on quest #${quest.id} (branch ${wt.branch}). Review its Changes tab and merge it when it looks right.`);
  return { status: "exported", quest: store.getQuest(quest.id), reused: !!reuse };
}
