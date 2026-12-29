"use client";
// Scheduled quests (step 17.2): list, pause, delete, and add. Posted quests land on the Notice Board.
import { useCallback, useEffect, useState } from "react";
import { describeSchedule, type Schedule, WEEKDAYS } from "@/src/store/schedule-time";
import { QUEST_TEMPLATES } from "@/src/store/templates";
import type { Difficulty } from "@/src/store/types";

const field = "mt-1 w-full rounded-md border border-stone bg-night px-3 py-2 text-mist";

export function SchedulesView() {
  const [list, setList] = useState<Schedule[] | null>(null);
  const [repos, setRepos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", description: "", repo_path: "", difficulty: "" as Difficulty | "", every: "weekly" as "daily" | "weekly", weekday: 1, hour: 9 });

  const load = useCallback(async () => {
    const r = await fetch("/api/schedules", { cache: "no-store" });
    if (r.ok) setList(await r.json());
  }, []);
  useEffect(() => {
    void load();
    fetch("/api/repos").then((r) => r.json()).then((x: string[]) => { setRepos(x); setForm((f) => ({ ...f, repo_path: f.repo_path || x[0] || "" })); });
  }, [load]);

  async function call(url: string, method: string, body?: object) {
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    setError(r.ok ? null : (await r.json()).error);
    void load();
    return r.ok;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const ok = await call("/api/schedules", "POST", {
      title: form.title, description: form.description, repo_path: form.repo_path, every: form.every, hour: form.hour,
      weekday: form.every === "weekly" ? form.weekday : undefined, difficulty: form.difficulty || undefined,
    });
    if (ok) setForm((f) => ({ ...f, title: "", description: "" }));
  }

  return (
    <>
      <p className="mt-2 text-mist">
        A schedule posts a quest to the <strong>Notice Board</strong> at the chosen time. Nothing runs until you move it to the War Room,
        so schedules never use your Claude plan on their own. If the last one is still untouched on the Notice Board, it isn&rsquo;t posted again.
      </p>
      {error && <p role="alert" className="mt-4 rounded-md border border-wax/50 bg-wax/15 px-4 py-2 text-parchment">{error}</p>}

      <section aria-labelledby="list-h" className="mt-6">
        <h2 id="list-h" className="text-2xl text-parchment">Schedules</h2>
        {!list ? <p className="mt-2 text-dim">Reading…</p> : list.length === 0 ? <p className="mt-2 text-dim">None yet.</p> : (
          <ul className="mt-3 space-y-3">
            {list.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-stone bg-hall px-4 py-3">
                <div className="min-w-0">
                  <p className="text-parchment">{s.title} {!s.enabled && <span className="text-sm text-candle">(paused)</span>}</p>
                  <p className="text-sm text-mist">{describeSchedule(s)}</p>
                  <p className="break-all font-mono text-xs text-dim">{s.repo_path}</p>
                  {s.last_run_at && <p className="text-xs text-dim">Last checked {new Date(s.last_run_at).toLocaleString()}{s.last_quest_id ? `, last posted quest #${s.last_quest_id}` : ""}</p>}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void call(`/api/schedules/${s.id}`, "PATCH", { enabled: !s.enabled })} className="rounded border border-stone px-3 py-1.5 text-mist hover:bg-stone">
                    {s.enabled ? "Pause" : "Resume"}
                  </button>
                  <button type="button" onClick={() => { if (window.confirm(`Delete the schedule "${s.title}"? Quests it already posted stay.`)) void call(`/api/schedules/${s.id}`, "DELETE"); }}
                    className="rounded border border-wax/70 px-3 py-1.5 text-parchment hover:bg-wax/20">
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form onSubmit={add} aria-labelledby="add-h" className="mt-8 rounded-lg border border-stone bg-hall/60 p-5">
        <h2 id="add-h" className="text-2xl text-parchment">Add a schedule</h2>
        <label className="mt-3 block text-sm">Start from a template (optional)
          <select defaultValue="" className={field} onChange={(e) => {
            const t = QUEST_TEMPLATES.find((x) => x.id === e.target.value);
            if (t) setForm((f) => ({ ...f, title: t.title, description: t.description, difficulty: t.difficulty ?? "" }));
          }}>
            <option value="">Blank</option>
            {QUEST_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="mt-3 block text-sm">Quest title
          <input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={field} placeholder="Weekly tests + security check" />
        </label>
        <label className="mt-3 block text-sm">Repo
          <select value={form.repo_path} onChange={(e) => setForm({ ...form, repo_path: e.target.value })} className={field}>
            {repos.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="mt-3 block text-sm">Description
          <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={field} />
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">How often
            <select value={form.every} onChange={(e) => setForm({ ...form, every: e.target.value as "daily" | "weekly" })} className={field}>
              <option value="weekly">Weekly</option>
              <option value="daily">Daily</option>
            </select>
          </label>
          {form.every === "weekly" && (
            <label className="block text-sm">Day
              <select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })} className={field}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm">Hour (local)
            <select value={form.hour} onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })} className={field}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
            </select>
          </label>
        </div>
        <button type="submit" className="mt-4 rounded-md bg-candle px-4 py-2 font-medium text-night hover:brightness-110">Add schedule</button>
      </form>
    </>
  );
}
