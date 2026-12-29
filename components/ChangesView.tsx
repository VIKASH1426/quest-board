"use client";
// "Changes" tab (step 14.1): the quest branch's diff against its base, one collapsible block per file.
// Added/removed lines keep their +/− sign, so colour is never the only signal.
import { useEffect, useState } from "react";
import type { DiffFile } from "@/src/runner/diff";

type Diff = { base: string; branch: string; exists: boolean; files: DiffFile[]; truncatedFiles: number };

const STATUS_LABEL: Record<DiffFile["status"], string> = {
  added: "new file", deleted: "deleted", modified: "changed", renamed: "renamed", binary: "binary",
};
const LINE_STYLE = {
  add: "bg-scout/10 text-mist",
  del: "bg-wax/20 text-mist",
  ctx: "text-dim",
  hunk: "bg-stone/50 text-knight",
} as const;
const SIGN = { add: "+", del: "−", ctx: " ", hunk: "" } as const;

export function ChangesView({ questId, refreshKey }: { questId: number; refreshKey: string }) {
  const [diff, setDiff] = useState<Diff | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/quests/${questId}/diff`, { cache: "no-store" })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json()).error))))
      .then((d: Diff) => { if (live) { setDiff(d); setError(null); } })
      .catch((e: Error) => { if (live) setError(e.message || "Couldn't load the changes."); });
    return () => { live = false; };
  }, [questId, refreshKey]); // reload when the quest changes (e.g. a new commit after a run)

  if (error) return <p role="alert" className="mt-3 text-wax">{error}</p>;
  if (!diff) return <p className="mt-3 text-dim">Reading the branch…</p>;
  if (!diff.exists) return <p className="mt-3 text-dim">No branch yet. It&rsquo;s created when the runner first works on this quest.</p>;
  if (diff.files.length === 0) return <p className="mt-3 text-dim">No changes on <code className="font-mono">{diff.branch}</code> compared with <code className="font-mono">{diff.base}</code> yet.</p>;

  const adds = diff.files.reduce((a, f) => a + f.additions, 0);
  const dels = diff.files.reduce((a, f) => a + f.deletions, 0);
  return (
    <div className="mt-3">
      <p className="text-sm text-dim">
        <code className="font-mono text-mist">{diff.branch}</code> compared with <code className="font-mono text-mist">{diff.base}</code>:{" "}
        {diff.files.length} file{diff.files.length === 1 ? "" : "s"}, <span className="text-scout">+{adds}</span> <span className="text-[#e0707a]">−{dels}</span>.
        Secrets are masked.
      </p>
      <ul className="mt-3 space-y-3">
        {diff.files.map((f) => (
          <li key={f.path}>
            <details open={diff.files.length <= 8} className="overflow-hidden rounded-md border border-stone">
              <summary className="cursor-pointer bg-hall px-3 py-2 text-sm">
                <span className="font-mono text-parchment">{f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}</span>{" "}
                <span className="text-dim">({STATUS_LABEL[f.status]})</span>{" "}
                <span className="text-scout">+{f.additions}</span> <span className="text-[#e0707a]">−{f.deletions}</span>
              </summary>
              {f.lines.length > 0 && (
                <pre className="overflow-x-auto bg-night text-[0.8rem] leading-5">
                  {f.lines.map((l, i) => (
                    <div key={i} className={`whitespace-pre px-3 ${LINE_STYLE[l.kind]}`}>
                      <span aria-hidden className="inline-block w-4 select-none">{SIGN[l.kind]}</span>
                      <span className="sr-only">{l.kind === "add" ? "added: " : l.kind === "del" ? "removed: " : ""}</span>
                      {l.text}
                    </div>
                  ))}
                </pre>
              )}
              {f.truncated && <p className="bg-hall px-3 py-1.5 text-xs text-dim">Long file: only the first lines are shown. Open the branch in your editor for the rest.</p>}
            </details>
          </li>
        ))}
      </ul>
      {diff.truncatedFiles > 0 && <p className="mt-2 text-sm text-dim">{diff.truncatedFiles} more files not shown.</p>}
    </div>
  );
}
