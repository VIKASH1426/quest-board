import Link from "next/link";
import { Avatar } from "@/components/bits";
import { CLASSES, PARTY } from "@/components/theme";
import { store } from "@/lib/server";
import { guildReport, partyStats } from "@/src/store/stats";
import { BADGES, badgesFor, levelFor, XP_PER_LEVEL, XP_RULES, xpFor } from "@/src/store/xp";

export const dynamic = "force-dynamic";

const ALL = { from: "0000", to: "9999" };

export default function PartyPage() {
  const stats = partyStats(store().db, ALL);
  const cost = guildReport(store().db, ALL).costByClass;
  const handedOut = stats.reduce((a, x) => a + x.delegations, 0);
  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-8">
      <Link href="/" className="text-dim hover:text-mist hover:underline">Back to the board</Link>
      <h1 className="mt-4 text-4xl text-parchment">The party</h1>
      <p className="mt-1 text-dim">Agents and their record across all quests. Counted from the quest log.</p>

      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {stats.map((s) => {
          const p = PARTY.find((m) => m.id === s.agent)!;
          const c = CLASSES[p.cls];
          const xp = xpFor(s, handedOut);
          const level = levelFor(xp);
          const badges = badgesFor(s);
          return (
            <li key={s.agent} className="rounded-lg bg-hall/70 p-5 ring-1 ring-stone">
              <div className="flex items-center gap-3">
                <Avatar agent={s.agent} size={48} active={s.delegations + s.actions > 0} />
                <div>
                  <h2 className="text-xl text-parchment">{p.title}</h2>
                  <p className="text-sm text-dim">{c.name}, {c.model}. {p.job}</p>
                </div>
              </div>
              <div className="mt-4">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-parchment">Level {level}</span>
                  <span className="text-dim">{xp} XP</span>
                </div>
                <meter min={0} max={XP_PER_LEVEL} value={xp % XP_PER_LEVEL} className="mt-1 h-2 w-full"
                  aria-label={`${p.title}: ${xp % XP_PER_LEVEL} of ${XP_PER_LEVEL} XP to level ${level + 1}`} />
                {badges.length > 0 && (
                  <ul aria-label="Badges" className="mt-2 flex flex-wrap gap-1.5">
                    {badges.map((b) => (
                      <li key={b.id} title={b.why} className="rounded-full border border-candle/50 bg-candle/10 px-2 py-0.5 text-xs text-candle">
                        ◆ {b.name}<span className="sr-only">: {b.why}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-x-4 gap-y-3 text-sm">
                <Stat label="Quests" value={s.quests} />
                <Stat label={s.agent === "brain" ? "Handed out" : "Given work"} value={s.agent === "brain" ? stats.reduce((a, x) => a + x.delegations, 0) : s.delegations} />
                <Stat label="Actions" value={s.actions} />
                <Stat label="Denied actions" value={s.denials} />
                <Stat label="Reports" value={s.agent === "brain" ? "n/a" : s.reports} />
                <Stat label="Review loops" value={s.reviewLoops} />
                <Stat label="Finished quests" value={s.finishedQuests} />
              </dl>
            </li>
          );
        })}
      </ul>

      <section className="mt-10">
        <h2 className="text-2xl text-parchment">How XP works</h2>
        <p className="text-sm text-dim">Counted from the quest log, like every other number here. A new level every {XP_PER_LEVEL} XP; XP never drops below 0.</p>
        <ul className="mt-2 grid gap-1 text-sm text-mist sm:grid-cols-2">
          <li>+{XP_RULES.finishedQuest} per finished quest it worked on (passed the Trial or merged)</li>
          <li>+{XP_RULES.report} per report delivered</li>
          <li>+{XP_RULES.handedOut} per piece of work the brain handed out</li>
          <li>{XP_RULES.reviewLoop} per review loop credited to it</li>
          <li>{XP_RULES.denial} per denied action</li>
        </ul>
        <h3 className="mt-4 text-lg text-parchment">Badges</h3>
        <ul className="mt-1 grid gap-1 text-sm text-mist sm:grid-cols-2">
          {BADGES.map((b) => <li key={b.id}><span className="text-candle">◆ {b.name}</span>: {b.why}</li>)}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-2xl text-parchment">est. cost by class</h2>
        <p className="text-sm text-dim">
          Claude Code reports cost per model, not per agent, so it's grouped by class. On your plan this is usage, not a bill.
        </p>
        <ul className="mt-3 flex flex-wrap gap-6">
          {(["Scout", "Knight", "Archmage", "Unattributed"] as const).map((k) => (
            <li key={k}>
              <span className="block text-2xl text-parchment">${cost[k].toFixed(2)}</span>
              <span className="text-sm text-dim">{k === "Unattributed" ? "Unattributed (older runs)" : `${k} (${CLASSES[k.toLowerCase() as "scout"].model})`}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <dt className="text-dim">{label}</dt>
      <dd className="text-lg text-parchment">{value}</dd>
    </div>
  );
}
