"use client";
// Search and filter all quests (step 17.4). Filters are reflected in the URL, so a search can be bookmarked.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DIFFICULTIES, type Quest, STATUSES } from "@/src/store/types";
import { Medal } from "./bits";
import { STATUS_META } from "./theme";

type Row = Quest & { spent: number };
const field = "mt-1 w-full rounded-md border border-stone bg-night px-3 py-2 text-mist";

export function HistoryView() {
  const [f, setF] = useState({ q: "", status: "", difficulty: "", repo: "" });
  const [repos, setRepos] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (filters: typeof f) => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    window.history.replaceState(null, "", qs.toString() ? `?${qs}` : window.location.pathname);
    const r = await fetch(`/api/quests/search?${qs}`, { cache: "no-store" });
    if (!r.ok) { setError((await r.json()).error); return; }
    setError(null);
    setRows(await r.json());
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const start = { q: p.get("q") ?? "", status: p.get("status") ?? "", difficulty: p.get("difficulty") ?? "", repo: p.get("repo") ?? "" };
    setF(start);
    void search(start);
    fetch("/api/repos").then((r) => r.json()).then(setRepos).catch(() => {});
  }, [search]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const next = { ...f, [k]: e.target.value };
    setF(next);
    if (k !== "q") void search(next); // selects apply at once; text applies on Enter / Search
  };

  return (
    <>
      <form role="search" onSubmit={(e) => { e.preventDefault(); void search(f); }} className="mt-6 grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <label className="block text-sm sm:col-span-3">Search title, description or report (or #id)
          <div className="flex gap-2">
            <input type="search" value={f.q} onChange={set("q")} className={field} placeholder="e.g. median, #12, security" />
            <button type="submit" className="mt-1 rounded-md bg-candle px-4 font-medium text-night hover:brightness-110">Search</button>
          </div>
        </label>
        <label className="block text-sm">Status
          <select value={f.status} onChange={set("status")} className={field}>
            <option value="">Any</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].name}</option>)}
          </select>
        </label>
        <label className="block text-sm">Difficulty
          <select value={f.difficulty} onChange={set("difficulty")} className={field}>
            <option value="">Any</option>
            {DIFFICULTIES.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
            <option value="unranked">Unranked</option>
          </select>
        </label>
        <label className="block text-sm">Repo
          <select value={f.repo} onChange={set("repo")} className={field}>
            <option value="">Any</option>
            {repos.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      </form>

      {error && <p role="alert" className="mt-4 text-wax">{error}</p>}
      {!rows ? <p className="mt-6 text-dim">Searching the archives…</p> : (
        <>
          <p className="mt-6 text-sm text-dim" aria-live="polite">{rows.length === 100 ? "Showing the newest 100 matches." : `${rows.length} quest${rows.length === 1 ? "" : "s"} found.`}</p>
          <ul className="mt-2 divide-y divide-stone/60 rounded-md border border-stone">
            {rows.map((q) => (
              <li key={q.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2.5">
                <Link href={`/quests/${q.id}`} className="min-w-0 flex-1 text-parchment hover:underline">#{q.id} {q.title}</Link>
                <span className="text-sm text-candle">{STATUS_META[q.status].name}</span>
                <Medal difficulty={q.difficulty} />
                <span className="text-xs text-dim">{new Date(q.created_at).toLocaleDateString()}</span>
                {q.spent > 0 && <span className="text-xs text-dim">est. ${q.spent.toFixed(2)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
