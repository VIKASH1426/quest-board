import { describe, expect, it } from "vitest";
import { budgetNotice, type QuestSnap, questNotices } from "../components/notify";

const snap = (id: number, status: QuestSnap["status"], report: string | null = null): QuestSnap => ({ id, title: `Q${id}`, status, report });
const map = (...qs: QuestSnap[]) => new Map(qs.map((q) => [q.id, q]));

describe("notifications (17.3)", () => {
  it("nothing on the first poll", () => {
    expect(questNotices(null, [snap(1, "awaiting_seal")])).toEqual([]);
  });

  it("announces a newly sealed-needed quest and a newly passed Trial, once", () => {
    const prev = map(snap(1, "war_room"), snap(2, "on_quest"), snap(3, "awaiting_seal"));
    const next = [snap(1, "awaiting_seal"), snap(2, "trial", "QUEST REPORT"), snap(3, "awaiting_seal")];
    expect(questNotices(prev, next).map((n) => [n.tag, n.title])).toEqual([
      ["seal-1", "Quest #1 needs your seal"],
      ["done-2", "Quest #2 passed the Trial"],
    ]);
    expect(questNotices(map(...next), next)).toEqual([]); // no change → no repeat
  });

  it("'trial' without a report (still being tested) isn't 'passed'", () => {
    expect(questNotices(map(snap(1, "on_quest")), [snap(1, "trial")])).toEqual([]);
  });

  it("daily budget: at 80%, once per day", () => {
    expect(budgetNotice({ spent: 3.9, limit: 5 }, "2026-11-23", null)).toBeNull();
    expect(budgetNotice({ spent: 4, limit: 5 }, "2026-11-23", null)?.title).toBe("Daily budget 80% used");
    expect(budgetNotice({ spent: 4.5, limit: 5 }, "2026-11-23", "2026-11-23")).toBeNull();
    expect(budgetNotice({ spent: 4.5, limit: 5 }, "2026-11-24", "2026-11-23")).not.toBeNull();
  });
});
