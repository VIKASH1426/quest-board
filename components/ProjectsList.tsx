"use client";
// Founded projects (step 14.5): see them, and remove one from Quest Board. Deleting the folder is a
// separate choice that needs the project's name typed in.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Project } from "@/src/store/types";

export function ProjectsList() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [repos, setRepos] = useState<string[]>([]);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [removing, setRemoving] = useState<Project | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/projects", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    setProjects(body.projects);
    setRepos(body.repos ?? []);
  }, []);
  /** Allowed repos that weren't founded here (from .env, e.g. the sandbox): they get a PM link too. */
  const same = (a: string, b: string) => a.replace(/[\\/]+$/, "").toLowerCase().replace(/\//g, "\\") === b.replace(/[\\/]+$/, "").toLowerCase().replace(/\//g, "\\");
  const envRepos = repos.filter((r) => !(projects ?? []).some((p) => same(p.path, r)));
  useEffect(() => { void load(); }, [load]);

  if (!projects) return <p className="mt-6 text-dim">Reading the guild&rsquo;s records…</p>;
  return (
    <>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"}
          className={`mt-4 rounded-md border px-4 py-2 ${message.kind === "error" ? "border-wax/50 bg-wax/15" : "border-scout/40 bg-scout/10"} text-parchment`}>
          {message.text}
        </p>
      )}
      {projects.length === 0 ? <p className="mt-6 text-dim">No projects founded yet. Use &ldquo;Found a project&rdquo; on the board.</p> : (
        <ul className="mt-6 space-y-3">
          {projects.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-stone bg-hall px-4 py-3">
              <div className="min-w-0">
                <p className="font-display text-lg text-parchment">{p.name}</p>
                <p className="break-all font-mono text-sm text-dim">{p.path}</p>
                <p className="text-sm text-mist">{p.status === "sealed" ? "Sealed: agents may work here." : "Awaiting your seal."}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {p.status === "sealed" && <PmLink repo={p.path} />}
                <button type="button" onClick={() => setRemoving(p)} className="rounded border border-wax/70 px-3 py-1.5 text-parchment hover:bg-wax/20">
                  Remove…
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {envRepos.length > 0 && (
        <section aria-labelledby="env-h" className="mt-8">
          <h2 id="env-h" className="text-2xl text-parchment">Other allowed repos</h2>
          <p className="text-sm text-dim">From <code className="font-mono">QUEST_REPO_ALLOWLIST</code> in .env.</p>
          <ul className="mt-3 space-y-3">
            {envRepos.map((r) => (
              <li key={r} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-stone bg-hall px-4 py-3">
                <p className="min-w-0 break-all font-mono text-sm text-mist">{r}</p>
                <PmLink repo={r} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {removing && (
        <RemoveDialog project={removing} onClose={() => setRemoving(null)}
          onDone={(text, kind) => { setMessage({ kind, text }); setRemoving(null); void load(); }} />
      )}
    </>
  );
}

/** Opens the product manager's room (chat + project map) for one repo (step 21). */
function PmLink({ repo }: { repo: string }) {
  return (
    <a href={`/pm?repo=${encodeURIComponent(repo)}`} className="rounded border border-candle/60 px-3 py-1.5 text-parchment hover:bg-candle/15">
      Talk to the PM
    </a>
  );
}

function RemoveDialog({ project, onClose, onDone }: { project: Project; onClose: () => void; onDone: (text: string, kind: "ok" | "error") => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [deleteFolder, setDeleteFolder] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const ready = !deleteFolder || typed === project.name;

  async function submit() {
    setBusy(true);
    const res = await fetch(`/api/projects/${project.id}`, {
      method: "DELETE", headers: { "content-type": "application/json" },
      body: JSON.stringify({ deleteFolder, confirmName: deleteFolder ? typed : undefined }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) { onDone(body.error, "error"); return; }
    onDone(body.folderDeleted ? `Removed "${body.removed}" and deleted ${body.path}.`
      : `Removed "${body.removed}" from Quest Board. Its folder is still at ${body.path}.`, "ok");
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="remove-h" className="m-auto w-[min(34rem,92vw)] rounded-lg border border-stone bg-hall p-6 text-mist backdrop:bg-night/70">
      <h2 id="remove-h" className="font-display text-2xl text-parchment">Remove &ldquo;{project.name}&rdquo;?</h2>
      <p className="mt-2">Agents won&rsquo;t be able to work in it any more. Its finished quests stay in the log. This is refused while it has active quests.</p>
      <label className="mt-4 flex items-start gap-2">
        <input type="checkbox" checked={deleteFolder} onChange={(e) => setDeleteFolder(e.target.checked)} className="mt-1.5" />
        <span>Also <strong className="text-parchment">delete the folder</strong> <code className="break-all font-mono text-sm">{project.path}</code>, with all its files and git history. This can&rsquo;t be undone.</span>
      </label>
      {deleteFolder && (
        <label className="mt-3 block">
          <span className="text-sm">Type <code className="font-mono text-parchment">{project.name}</code> to confirm</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off"
            className="mt-1 w-full rounded-md border border-stone bg-night px-3 py-2 font-mono text-mist" />
        </label>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" onClick={() => ref.current?.close()} className="rounded px-3 py-1.5 text-mist hover:underline">Cancel</button>
        <button type="button" disabled={!ready || busy} onClick={() => void submit()}
          className="rounded bg-wax px-4 py-1.5 font-medium text-parchment hover:brightness-110 disabled:opacity-50">
          {busy ? "Removing…" : deleteFolder ? "Remove and delete folder" : "Remove from Quest Board"}
        </button>
      </div>
    </dialog>
  );
}
