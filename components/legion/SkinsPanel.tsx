"use client";
// The Skins settings panel: choose the active skin, rename soldiers, preview every state, and
// "Validate skin" (missing files, wrong sizes, unsafe SVGs, unknown states, JSON errors, in plain language).
import { useEffect, useRef, useState } from "react";
import { resolveImage, type Problem, type SkinManifest } from "@/src/presence/skins";
import type { Soldier } from "@/src/presence/soldiers";
import { SOLDIER_STATES } from "@/src/presence/types";
import { SOLDIER } from "./geometry";
import type { LegionSettings } from "./settings";
import { SoldierFigure, type SoldierArt } from "./SoldierToken";

export interface SkinReport { id: string; manifest: SkinManifest | null; problems: Problem[]; ok: boolean }

/** Load and validate the active skin (nothing to load for the built-in one). */
export function useSkin(id: string): SkinReport | null {
  const [report, setReport] = useState<SkinReport | null>(null);
  useEffect(() => {
    if (id === "default") { setReport(null); return; }
    let alive = true;
    fetch(`/api/legion/skins/${encodeURIComponent(id)}`)
      .then((r) => r.json() as Promise<SkinReport>)
      .then((r) => { if (alive) setReport(r); })
      .catch(() => { if (alive) setReport({ id, manifest: null, ok: false, problems: [{ level: "error", message: "Couldn't load the skin (is the UI server running?)." }] }); });
    return () => { alive = false; };
  }, [id]);
  return report;
}

/** The image to draw for an agent in a state, or null for the built-in silhouette. */
export function artFrom(report: SkinReport | null, agent: string, state: Parameters<typeof resolveImage>[2]): SoldierArt | null {
  const m = report?.manifest ?? null;
  const file = resolveImage(m, agent, state);
  if (!m || !file || !report) return null;
  return { src: `/skins/${report.id}/${encodeURIComponent(file)}`, pixelated: m.pixelated, width: m.size.width, height: m.size.height };
}

export function SkinsPanel({ open, onClose, settings, update, soldiers, defaults }: {
  open: boolean;
  onClose: () => void;
  settings: LegionSettings;
  update: (patch: Partial<LegionSettings>) => void;
  soldiers: Soldier[]; // as shown now (with renames)
  defaults: Record<string, string>; // names without Vikash's renames
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [skins, setSkins] = useState<{ id: string; name: string }[]>([]);
  const [checked, setChecked] = useState<SkinReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [previewAgent, setPreviewAgent] = useState("quick-fixer");
  const active = useSkin(settings.skin);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    fetch("/api/legion/skins").then((r) => r.json()).then((r) => setSkins(r.skins ?? [])).catch(() => setSkins([{ id: "default", name: "Default Legion (built in)" }]));
  }, [open]);
  useEffect(() => { setChecked(null); }, [settings.skin]);

  async function validate() {
    setChecking(true);
    try {
      const r = await fetch(`/api/legion/skins/${encodeURIComponent(settings.skin)}`);
      setChecked((await r.json()) as SkinReport);
    } catch {
      setChecked({ id: settings.skin, manifest: null, ok: false, problems: [{ level: "error", message: "Couldn't reach the UI server." }] });
    } finally {
      setChecking(false);
    }
  }

  const preview = soldiers.find((s) => s.agent === previewAgent) ?? soldiers[0];
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="skins-title"
      className="legion m-auto max-h-[90dvh] w-[min(720px,calc(100vw-32px))] overflow-y-auto rounded-2xl p-6 text-warm"
      style={{ border: "1px solid rgb(255 140 70 / 0.3)" }}>
      <div className="flex items-start justify-between gap-3">
        <h2 id="skins-title" className="m-0 text-2xl" style={{ fontFamily: "var(--font-legion-display)" }}>Skins</h2>
        <button type="button" className="legion-btn" onClick={onClose}>Close</button>
      </div>
      <p className="mt-1 text-sm text-warm-muted">Swap the soldiers' art without changing code. How to make a skin: docs/skins.md. Saved in this browser only.</p>

      <section className="mt-5">
        <label className="block">
          <span className="legion-label text-warm-muted">ACTIVE SKIN</span>
          <select value={settings.skin} onChange={(e) => update({ skin: e.target.value })}
            className="mt-1 block w-full rounded-lg px-3 py-2" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.3)" }}>
            {(skins.length ? skins : [{ id: "default", name: "Default Legion (built in)" }]).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            {settings.skin !== "default" && !skins.some((s) => s.id === settings.skin) && <option value={settings.skin}>{settings.skin} (not found)</option>}
          </select>
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="legion-btn" onClick={validate} disabled={checking || settings.skin === "default"}>
            {checking ? "Checking…" : "Validate skin"}
          </button>
          {settings.skin === "default" && <span className="text-sm text-warm-muted">The built-in silhouettes need no checking.</span>}
        </div>
        {checked && (
          <div role="status" className="mt-3 rounded-xl p-3 text-sm" style={{ background: "#17110f" }}>
            <p className="m-0 font-semibold">
              {checked.problems.length === 0 ? "All good: every image is there, the right size, and safe."
                : checked.ok ? "Usable, with warnings:" : checked.manifest ? "Usable in part. These images won't be shown:" : "This skin can't be used. The built-in silhouettes are shown instead:"}
            </p>
            <ul className="m-0 mt-1 flex flex-col gap-1 pl-5">
              {checked.problems.map((p, i) => <li key={i} style={{ color: p.level === "error" ? "#ff8a7a" : "#ffcf9a" }}>{p.level === "error" ? "Problem" : "Note"}: {p.message}</li>)}
            </ul>
          </div>
        )}
      </section>

      <section className="mt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h3 className="legion-label m-0 text-warm-muted">PREVIEW EVERY STATE</h3>
          <select aria-label="Soldier to preview" value={preview?.agent} onChange={(e) => setPreviewAgent(e.target.value)}
            className="rounded-lg px-2 py-1 text-sm" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.3)" }}>
            {soldiers.map((s) => <option key={s.agent} value={s.agent}>{s.name} ({s.agent})</option>)}
          </select>
        </div>
        {preview && (
          <ul className="m-0 mt-3 grid list-none grid-cols-4 gap-3 p-0 sm:grid-cols-7">
            {SOLDIER_STATES.map((state) => (
              <li key={state} className="flex flex-col items-center gap-2 rounded-xl pb-2 pt-5" style={{ background: "#0d0b10" }}>
                <div style={{ width: SOLDIER.w, height: SOLDIER.h }} className="relative">
                  <SoldierFigure soldier={preview} state={state} art={artFrom(active, preview.agent, state)} />
                </div>
                <span className="text-xs text-warm-muted">{state}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6">
        <h3 className="legion-label m-0 text-warm-muted">NAMES</h3>
        <p className="m-0 mt-1 text-sm text-warm-muted">Leave a box empty to use the default name. Your names win over a skin's.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {soldiers.map((s) => (
            <label key={s.agent} className="flex items-center gap-2 text-sm">
              <span className="w-36 shrink-0 truncate text-warm-muted">{s.agent}</span>
              <input value={settings.names[s.agent] ?? ""} placeholder={defaults[s.agent] ?? s.name} maxLength={24}
                onChange={(e) => {
                  const names = { ...settings.names };
                  if (e.target.value.trim()) names[s.agent] = e.target.value; else delete names[s.agent];
                  update({ names });
                }}
                className="min-w-0 flex-1 rounded-lg px-2 py-1" style={{ background: "#17110f", border: "1px solid rgb(255 140 70 / 0.25)" }} />
            </label>
          ))}
        </div>
      </section>
    </dialog>
  );
}
