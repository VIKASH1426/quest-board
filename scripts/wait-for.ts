// Wait until a quest leaves the given status(es), then print its quest log. For checks and debugging.
// Usage: npx tsx scripts/wait-for.ts <questId> <status,status> [timeoutMinutes]
import { dbPath } from "../src/config";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const [idArg, statuses, mins = "20"] = process.argv.slice(2);
const id = Number(idArg);
const waitWhile = new Set(statuses.split(","));
const store = new QuestStore(openDb(dbPath()));
const deadline = Date.now() + Number(mins) * 60_000;

while (waitWhile.has(store.getQuest(id).status) && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 3000));
}
const q = store.getQuest(id);
console.log(`Quest #${id} is now: ${q.status} | difficulty ${q.difficulty} | branch ${q.branch} | attempts ${q.attempts} | review loops ${q.review_loops}`);
for (const e of store.listEvents(id)) {
  const cost = e.cost_usd_est != null ? ` (est. cost $${e.cost_usd_est.toFixed(3)})` : "";
  console.log(`  [${e.agent}] ${e.type}: ${e.summary.replace(/\n/g, "\n      ")}${cost}`);
}
