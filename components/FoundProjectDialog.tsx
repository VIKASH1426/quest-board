"use client";
import { useEffect, useRef, useState } from "react";

// Same native <dialog> pattern as the quest wizard (focus trap, Esc, backdrop for free).
// One page, not steps: the three answers read best side by side.

const NAME_HINT = "3-50 lowercase letters, numbers or dashes, e.g. recipe-box";
const NAME_OK = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

export function FoundProjectDialog({ open, onClose, onFounded }: { open: boolean; onClose: () => void; onFounded: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [root, setRoot] = useState("");
  const [name, setName] = useState("");
  const [what, setWhat] = useState("");
  const [who, setWho] = useState("");
  const [done, setDone] = useState("");
  const [discussFirst, setDiscussFirst] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setName(""); setWhat(""); setWho(""); setDone(""); setDiscussFirst(false); setError(null);
      d.showModal();
      fetch("/api/projects").then((r) => r.json()).then((x: { root: string }) => setRoot(x.root)).catch(() => {});
    }
    if (!open && d.open) d.close();
  }, [open]);

  const nameOk = NAME_OK.test(name);
  const ready = nameOk && what.trim() && who.trim() && done.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    setError(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, what, who, done, discussFirst }),
    });
    setSaving(false);
    if (!res.ok) { setError((await res.json()).error ?? "The project could not be founded."); return; }
    onFounded();
    onClose();
  }

  const field = "mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2 placeholder:text-ink-soft/60";

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="found-title"
      className="parchment m-auto w-[min(36rem,calc(100vw-2rem))] rounded-lg p-0 text-ink"
    >
      <form onSubmit={submit} className="p-6">
        <h2 id="found-title" className="text-2xl">Found a project</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Quest Board makes the folder, runs <code className="font-mono">git init</code>, writes starter docs and commits them.
          Agents can't work in it until you seal it.
        </p>

        <div className="mt-5 space-y-4">
          <label className="block">
            <span className="block font-medium">Name</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase().replace(/[\s_]+/g, "-"))}
              maxLength={50}
              placeholder="recipe-box"
              aria-describedby="found-name-hint"
              className={`${field} font-mono`}
            />
            <span id="found-name-hint" className="mt-1 block text-sm text-ink-soft">
              {name && !nameOk ? NAME_HINT : <>Will be created at <span className="font-mono">{root ? `${root}\\${name || "…"}` : "…"}</span></>}
            </span>
          </label>

          <label className="block">
            <span className="block font-medium">What does it do?</span>
            <textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={2} className={field} />
          </label>
          <label className="block">
            <span className="block font-medium">Who is it for?</span>
            <textarea value={who} onChange={(e) => setWho(e.target.value)} rows={2} className={field} />
          </label>
          <label className="block">
            <span className="block font-medium">What does &ldquo;done&rdquo; look like?</span>
            <textarea value={done} onChange={(e) => setDone(e.target.value)} rows={3} className={field} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={discussFirst} onChange={(e) => setDiscussFirst(e.target.checked)} className="mt-1.5" />
            <span>
              <span className="font-medium">Discuss it with the product manager first.</span>{" "}
              <span className="text-sm text-ink-soft">Sealing opens the PM chat instead of posting the &ldquo;write the docs&rdquo; quest. Quests are posted when you approve the map.</span>
            </span>
          </label>
        </div>

        {error && <p role="alert" className="mt-3 rounded bg-wax/10 px-3 py-2 text-sm text-wax">{error}</p>}

        <div className="mt-6 flex items-center justify-between gap-3">
          <button type="button" onClick={onClose} className="px-2 py-1.5 text-ink-soft hover:underline">Cancel</button>
          <button type="submit" disabled={!ready || saving} className="rounded bg-candle px-4 py-2 font-medium text-night hover:brightness-110 disabled:opacity-40">
            {saving ? "Founding…" : "Found project"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
