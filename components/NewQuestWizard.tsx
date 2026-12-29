"use client";
import { useEffect, useRef, useState } from "react";
import type { Difficulty } from "@/src/store/types";
import { QUEST_TEMPLATES } from "@/src/store/templates";
import { MEDALS } from "./theme";

// Native <dialog> + showModal() gives us a focus trap, Esc-to-close and a backdrop for free.

const STEPS = ["Title", "Repo", "Description", "Difficulty"] as const;

export function NewQuestWizard({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [repos, setRepos] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [repo, setRepo] = useState("");
  const [description, setDescription] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [needsBrowser, setNeedsBrowser] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setStep(0); setTitle(""); setDescription(""); setDifficulty(""); setNeedsBrowser(false); setError(null);
      d.showModal();
      fetch("/api/repos").then((r) => r.json()).then((list: string[]) => { setRepos(list); setRepo(list[0] ?? ""); });
    }
    if (!open && d.open) d.close();
  }, [open]);

  const canNext = step === 0 ? title.trim().length > 0 : step === 1 ? repo !== "" : true;

  async function submit() {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/quests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, repo_path: repo, description, difficulty: difficulty || undefined, needs_browser: needsBrowser }),
    });
    setSaving(false);
    if (!res.ok) { setError((await res.json()).error ?? "The quest could not be posted."); return; }
    onCreated();
    onClose();
  }

  function next(e: React.FormEvent) {
    e.preventDefault();
    if (!canNext) return;
    if (step < STEPS.length - 1) setStep(step + 1);
    else void submit();
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="wizard-title"
      className="parchment m-auto w-[min(34rem,calc(100vw-2rem))] rounded-lg p-0 text-ink"
    >
      <form onSubmit={next} className="p-6">
        <h2 id="wizard-title" className="text-2xl">Post a quest</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </p>

        <div className="mt-5 min-h-36">
          {step === 0 && (
            <label className="mb-4 block">
              <span className="block font-medium">Start from a template <span className="font-normal text-ink-soft">(optional)</span></span>
              <select
                defaultValue=""
                onChange={(e) => {
                  const t = QUEST_TEMPLATES.find((x) => x.id === e.target.value);
                  if (!t) return;
                  setTitle(t.title); setDescription(t.description); setDifficulty(t.difficulty ?? "");
                }}
                className="mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2"
              >
                <option value="">Blank quest</option>
                {QUEST_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <span className="mt-1 block text-sm text-ink-soft">Fills in the title, description and a difficulty guess. Replace the &lt;placeholders&gt;.</span>
            </label>
          )}
          {step === 0 && (
            <label className="block">
              <span className="block font-medium">What needs doing?</span>
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                placeholder="Fix the typo in strings.ts"
                className="mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2 placeholder:text-ink-soft/60"
              />
            </label>
          )}

          {step === 1 && (
            <fieldset>
              <legend className="font-medium">Which repo?</legend>
              <p className="text-sm text-ink-soft">Only allowlisted repos can be chosen: your .env list, plus projects you have sealed.</p>
              <div className="mt-3 space-y-2">
                {repos.map((r) => (
                  <label key={r} className="flex cursor-pointer items-center gap-2">
                    <input type="radio" name="repo" value={r} checked={repo === r} onChange={() => setRepo(r)} className="accent-wax" />
                    <span className="font-mono text-sm">{r}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <label className="block">
              <span className="block font-medium">Describe it</span>
              <span className="block text-sm text-ink-soft">What "done" looks like, files you know about, anything to avoid. Optional.</span>
              <textarea
                autoFocus
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={5}
                className="mt-2 w-full rounded border border-ink/25 bg-white/50 px-3 py-2"
              />
            </label>
          )}
          {step === 2 && (
            <label className="mt-3 flex items-start gap-2">
              <input type="checkbox" checked={needsBrowser} onChange={(e) => setNeedsBrowser(e.target.checked)} className="mt-1" />
              <span>
                <span className="font-medium">Needs a browser</span>
                <span className="block text-sm text-ink-soft">The runner starts the project&rsquo;s <code>npm run dev</code> and the e2e-runner checks the pages in a headless browser that can only open that local address.</span>
              </span>
            </label>
          )}

          {step === 3 && (
            <fieldset>
              <legend className="font-medium">Your guess at the difficulty</legend>
              <p className="text-sm text-ink-soft">The brain makes the final call when it plans.</p>
              <div className="mt-3 grid gap-2">
                {(["", "bronze", "silver", "gold"] as const).map((d) => (
                  <label key={d || "none"} className="flex cursor-pointer items-center gap-2">
                    <input type="radio" name="difficulty" checked={difficulty === d} onChange={() => setDifficulty(d)} className="accent-wax" />
                    {d ? (
                      <span>
                        <span aria-hidden style={{ color: MEDALS[d].color, textShadow: "0 0 1px #2a2015" }}>{MEDALS[d].glyph} </span>
                        {MEDALS[d].name} <span className="text-sm text-ink-soft">({MEDALS[d].meaning})</span>
                      </span>
                    ) : (
                      <span>No guess, let the brain decide</span>
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        {error && <p role="alert" className="mt-3 rounded bg-wax/10 px-3 py-2 text-sm text-wax">{error}</p>}

        <div className="mt-6 flex items-center justify-between gap-3">
          <button type="button" onClick={step === 0 ? onClose : () => setStep(step - 1)} className="px-2 py-1.5 text-ink-soft hover:underline">
            {step === 0 ? "Cancel" : "Back"}
          </button>
          <button type="submit" disabled={!canNext || saving} className="rounded bg-candle px-4 py-2 font-medium text-night hover:brightness-110 disabled:opacity-40">
            {step < STEPS.length - 1 ? "Next" : saving ? "Posting…" : "Post quest"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
