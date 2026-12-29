// Approve or deny a quest's pending request from the terminal (the UI does the same in step 6).
// Usage: npx tsx scripts/seal.ts <questId> approve|deny ["reason"]
import { dbPath } from "../src/config";
import { openDb } from "../src/store/db";
import { QuestStore } from "../src/store/store";

const [idArg, verdict, reason] = process.argv.slice(2);
if (!idArg || !["approve", "deny"].includes(verdict)) {
  console.error('Usage: npx tsx scripts/seal.ts <questId> approve|deny ["reason"]');
  process.exit(2);
}
const store = new QuestStore(openDb(dbPath()));
const pending = store.listApprovals(Number(idArg)).find((a) => a.status === "pending");
if (!pending) { console.error(`Quest ${idArg} has no pending approval.`); process.exit(1); }
const a = store.sealDecision(pending.id, verdict === "approve", reason);
console.log(`${a.kind} ${a.status}. Quest is now: ${store.getQuest(Number(idArg)).status}`);
