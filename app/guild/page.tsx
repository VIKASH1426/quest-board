import Link from "next/link";
import { MEDALS } from "@/components/theme";
import { store } from "@/lib/server";
import { usd } from "@/src/store/budget";
import { guildReport, weekWindow } from "@/src/store/stats";

export const dynamic = "force-dynamic";

const day = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

export default async function GuildReportPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const offset = Math.min(0, Number((await searchParams).week ?? 0) || 0); // 0 = this week, -1 = last week…
  const w = weekWindow(offset);
  const r = guildReport(store().db, w);
  const lastDay = new Date(Date.parse(w.to) - 1).toISOString();
  const loops = Object.entries(r.reviewLoopsByAgent).filter(([, n]) => n > 0);
  const k = r.costs;

  return (
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-8">
      <Link href="/" className="text-dim hover:text-mist hover:underline">Back to the board</Link>
      <h1 className="mt-4 text-4xl text-parchment">Guild report</h1>
      <p className="text-sm text-dim">weekly report</p>

      <nav aria-label="Choose week" className="mt-4 flex items-center gap-4">
        <Link href={`/guild?week=${offset - 1}`} className="rounded bg-stone px-3 py-1 text-mist hover:bg-hall">Earlier week</Link>
        <span className="text-parchment">{day(w.from)} to {day(lastDay)}{offset === 0 ? " (this week)" : ""}</span>
        {offset < 0 && <Link href={`/guild?week=${offset + 1}`} className="rounded bg-stone px-3 py-1 text-mist hover:bg-hall">Later week</Link>}
      </nav>

      <article className="parchment mt-6 rounded-lg px-6 py-6 text-ink">
        <section>
          <h2 className="text-2xl">Quests</h2>
          <p className="mt-1">
            <strong>{r.completed.length}</strong> completed and <strong>{r.fallen.length}</strong> fallen this week.
          </p>
          {r.completed.length + r.fallen.length > 0 && (
            <ul className="mt-2 space-y-1">
              {r.completed.map((q) => <li key={`c${q.id}`}>Completed: <Link className="underline" href={`/quests/${q.id}`}>#{q.id} {q.title}</Link></li>)}
              {r.fallen.map((q) => <li key={`f${q.id}`}>Fallen: <Link className="underline" href={`/quests/${q.id}`}>#{q.id} {q.title}</Link></li>)}
            </ul>
          )}
        </section>

        <section className="mt-6">
          <h2 className="text-2xl">Time per difficulty</h2>
          <p className="text-sm text-ink-soft">Average time agents spent working per quest (sum of run durations).</p>
          {r.timeByDifficulty.length === 0 ? <p className="mt-1">No runs this week.</p> : (
            <table className="mt-2 w-full max-w-md text-left">
              <thead><tr className="border-b border-ink/20"><th className="py-1 font-medium">Difficulty</th><th className="font-medium">Quests</th><th className="font-medium">Average</th></tr></thead>
              <tbody>
                {r.timeByDifficulty.map((t) => (
                  <tr key={t.difficulty} className="border-b border-ink/10">
                    <td className="py-1">{t.difficulty === "unranked" ? "Unranked" : `${MEDALS[t.difficulty].glyph} ${MEDALS[t.difficulty].name} (${MEDALS[t.difficulty].meaning})`}</td>
                    <td>{t.quests}</td>
                    <td>{t.avgMinutes} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="mt-6">
          <h2 className="text-2xl">Review loops</h2>
          <p className="text-sm text-ink-soft">Extra rounds after the first review, credited to the agent that implemented the quest.</p>
          <p className="mt-1">{loops.length === 0 ? "None. Every change passed review the first time." : loops.map(([a, n]) => `${a}: ${n}`).join(", ")}</p>
        </section>

        <section className="mt-6">
          <h2 className="text-2xl">Misrouted quests</h2>
          <p className="text-sm text-ink-soft">The implementing agent didn't match the routing rules for the quest's difficulty.</p>
          {r.misrouted.length === 0 ? <p className="mt-1">None.</p> : (
            <ul className="mt-2 space-y-1">
              {r.misrouted.map((m) => (
                <li key={m.id}><Link className="underline" href={`/quests/${m.id}`}>#{m.id} {m.title}</Link>: {MEDALS[m.difficulty].name} went to {m.routedTo.join(", ")}, expected {m.expected}.</li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-6">
          <h2 className="text-2xl">est. cost</h2>
          <p className="text-sm text-ink-soft">Grouped by class (Claude Code reports cost per model). On your plan this is usage, not a bill.</p>
          <p className="mt-1">
            Total ${r.totalCost.toFixed(2)}: Scout ${r.costByClass.Scout.toFixed(2)}, Knight ${r.costByClass.Knight.toFixed(2)}, Archmage ${r.costByClass.Archmage.toFixed(2)}
            {r.costByClass.Unattributed > 0 && `, unattributed (older runs) $${r.costByClass.Unattributed.toFixed(2)}`}.
          </p>
        </section>

        <section className="mt-6">
          <h2 className="text-2xl">Where the usage went</h2>
          <p className="text-sm text-ink-soft">All est. cost, in this week&rsquo;s runs unless noted.</p>
          <dl className="mt-2 grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
            <dt className="font-medium">By difficulty</dt>
            <dd>
              {(["bronze", "silver", "gold"] as const).map((d) => `${MEDALS[d].glyph} ${MEDALS[d].name} ${usd(k.byDifficulty[d])}`).join(", ")}
              {k.byDifficulty.unranked > 0 && `, unranked ${usd(k.byDifficulty.unranked)}`}
            </dd>
            <dt className="font-medium">Per finished quest</dt>
            <dd>
              {k.finished.perQuest == null ? "No quest passed the Trial this week."
                : `${usd(k.finished.perQuest)} on average, over ${k.finished.quests} quest${k.finished.quests === 1 ? "" : "s"} that passed the Trial or were merged (their whole cost, any week).`}
            </dd>
            <dt className="font-medium">Wasted</dt>
            <dd>
              {usd(k.wasted.total)}: fallen quests {usd(k.wasted.fallen)}, retried runs {usd(k.wasted.retried)}, rejected plans {usd(k.wasted.rejectedPlans)}.
            </dd>
            <dt className="font-medium">Cache hit rate</dt>
            <dd>
              {k.cache.hitRate == null ? "No token data yet (tracked from step 13.3 on)."
                : `${Math.round(k.cache.hitRate * 100)}% of input tokens were read from the cache (cheaper than fresh input).`}
            </dd>
          </dl>
        </section>
      </article>
    </main>
  );
}
