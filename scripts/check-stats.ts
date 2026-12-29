// Step 8 check: compare the report's numbers with raw SQL on the real events table.
// Usage: npx tsx scripts/check-stats.ts
import { dbPath } from "../src/config";
import { openDb } from "../src/store/db";
import { guildReport, partyStats } from "../src/store/stats";

const db = openDb(dbPath());
const ALL = { from: "0000", to: "9999" };
const sql = (q: string, ...a: unknown[]) => (db.prepare(q).get(...a) as { n: number }).n;
const rows: [string, number, number][] = [];
const check = (label: string, report: number, raw: number) => rows.push([label, report, raw]);

for (const p of partyStats(db, ALL)) {
  check(`${p.agent}: given work`, p.delegations, sql("SELECT COUNT(*) n FROM events WHERE type='delegate' AND summary LIKE ?", `→ ${p.agent}:%`));
  check(`${p.agent}: actions`, p.actions, sql("SELECT COUNT(*) n FROM events WHERE type='tool_call' AND agent=?", p.agent));
  check(`${p.agent}: denied`, p.denials, sql("SELECT COUNT(*) n FROM events WHERE type='error' AND agent=? AND summary LIKE 'Denied:%'", p.agent));
}
const r = guildReport(db, ALL);
check("completed", r.completed.length, sql("SELECT COUNT(DISTINCT quest_id) n FROM events WHERE type='status_change' AND summary LIKE '%→ completed'"));
check("fallen", r.fallen.length, sql("SELECT COUNT(DISTINCT quest_id) n FROM events WHERE type='status_change' AND summary LIKE '%→ fallen'"));
check("total est. cost (cents)", Math.round(r.totalCost * 100), Math.round(sql("SELECT COALESCE(SUM(cost_usd_est),0) n FROM events") * 100));

// Step 13.6 cost report, each number re-derived in SQL only.
const k = r.costs;
const cents = (n: number) => Math.round(n * 100);
const fallenIds = "SELECT quest_id FROM events WHERE type='status_change' AND summary LIKE '%→ fallen'";
for (const d of ["bronze", "silver", "gold"] as const) {
  check(`cost ${d} (cents)`, cents(k.byDifficulty[d]), cents(sql("SELECT COALESCE(SUM(e.cost_usd_est),0) n FROM events e JOIN quests q ON q.id=e.quest_id WHERE q.difficulty=?", d)));
}
check("cost unranked (cents)", cents(k.byDifficulty.unranked), cents(sql("SELECT COALESCE(SUM(e.cost_usd_est),0) n FROM events e JOIN quests q ON q.id=e.quest_id WHERE q.difficulty IS NULL")));
const finishedIds = "SELECT quest_id FROM events WHERE (type='result' AND summary LIKE 'Trial complete%') OR (type='status_change' AND summary LIKE '%→ completed')";
check("finished quests", k.finished.quests, sql(`SELECT COUNT(DISTINCT quest_id) n FROM (${finishedIds})`));
check("finished cost (cents)", cents(k.finished.cost), cents(sql(`SELECT COALESCE(SUM(cost_usd_est),0) n FROM events WHERE quest_id IN (${finishedIds})`)));
check("wasted: fallen (cents)", cents(k.wasted.fallen), cents(sql(`SELECT COALESCE(SUM(cost_usd_est),0) n FROM events WHERE quest_id IN (${fallenIds})`)));
// A wasted run = its "Run ended" line up to the marker (retry or torn plan), for quests that didn't fall.
const runBefore = (marker: string) => sql(
  `SELECT COALESCE(SUM(e.cost_usd_est),0) n FROM events m JOIN events e ON e.quest_id = m.quest_id AND e.id < m.id
     AND e.id >= (SELECT MAX(x.id) FROM events x WHERE x.quest_id = m.quest_id AND x.id < m.id AND x.summary LIKE 'Run ended:%')
   WHERE m.summary LIKE ? AND m.quest_id NOT IN (${fallenIds})`, marker);
check("wasted: retried (cents)", cents(k.wasted.retried), cents(runBefore("%Retrying once.")));
check("wasted: torn plans (cents)", cents(k.wasted.rejectedPlans), cents(runBefore("Torn (denied): plan%")));
check("cache-read tokens", k.cache.read, sql("SELECT COALESCE(SUM(tokens_cache_read),0) n FROM events WHERE tokens_in IS NOT NULL"));
check("input tokens", k.cache.input, sql("SELECT COALESCE(SUM(tokens_in + tokens_cache_read + tokens_cache_write),0) n FROM events WHERE tokens_in IS NOT NULL"));

// Step 18.4: finished quests per agent (the base of XP). An agent "worked on" a quest if it logged an event
// there or was delegated to there; finished = "Trial complete" or merged.
const finishedSql = "SELECT quest_id FROM events WHERE (type='result' AND summary LIKE 'Trial complete%') OR (type='status_change' AND summary LIKE '%→ completed')";
for (const p of partyStats(db, ALL)) {
  check(`${p.agent}: finished quests`, p.finishedQuests, sql(
    `SELECT COUNT(DISTINCT quest_id) n FROM events WHERE quest_id IN (${finishedSql}) AND (agent = ? OR (type = 'delegate' AND summary LIKE ?))`,
    p.agent, `→ ${p.agent}:%`));
}

let bad = 0;
for (const [label, a, b] of rows) {
  const ok = a === b;
  if (!ok) bad++;
  console.log(`${ok ? "OK  " : "DIFF"} ${label.padEnd(28)} report=${a}  sql=${b}`);
}
console.log(bad ? `${bad} mismatches` : "All report numbers match the events table.");
process.exit(bad ? 1 : 0);
