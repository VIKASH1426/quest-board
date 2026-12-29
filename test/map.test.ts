// The project map's rules (step 21.2): drafts, whys, links, approval → quests, live status, checks, flags.
import { beforeEach, describe, expect, it } from "vitest";
import { SANDBOX_REPO } from "../src/config";
import { openDb } from "../src/store/db";
import { ProjectMap } from "../src/store/map";
import { QuestStore } from "../src/store/store";

process.env.QUEST_REPO_ALLOWLIST = SANDBOX_REPO;

let store: QuestStore;
let map: ProjectMap;
beforeEach(() => { store = new QuestStore(openDb(":memory:")); map = new ProjectMap(store); });

/** A small map: one flow, two quests (q2 after q1), one decision. */
function smallMap() {
  const flow = map.addItem(SANDBOX_REPO, { kind: "flow", title: "Split a bill", why: "The whole point of the app", acceptance: "$100, 10% tip, 3 people → $36.67, $36.67, $36.66" });
  const q1 = map.addItem(SANDBOX_REPO, { kind: "quest", title: "Tip maths", why: "The split needs the total with tip" });
  const q2 = map.addItem(SANDBOX_REPO, { kind: "quest", title: "Split form", why: "People type the bill here", details: "One page with three inputs." });
  const d = map.addItem(SANDBOX_REPO, { kind: "decision", title: "Round down, give leftovers to the first person", why: "Totals must add up exactly" });
  map.link(q1.id, flow.id, "serves");
  map.link(q2.id, flow.id, "serves");
  map.link(q1.id, d.id, "uses");
  map.link(q2.id, q1.id, "depends_on");
  return { flow, q1, q2, d };
}

/** Walk a posted quest to "merged" the legal way. */
function merge(id: number) {
  for (const s of ["war_room", "awaiting_seal", "trial", "completed"] as const) store.updateQuest(id, { status: s });
}

describe("map items", () => {
  it("new items are drafts and must say why", () => {
    expect(() => map.addItem(SANDBOX_REPO, { kind: "quest", title: "x", why: "  " })).toThrow(/needs a why/);
    expect(() => map.addItem(SANDBOX_REPO, { kind: "quest", title: "x", why: "y", acceptance: "z" })).toThrow(/Only flows/);
    const i = map.addItem(SANDBOX_REPO, { kind: "flow", title: "Sign up", why: "No account, no app" });
    expect(i).toMatchObject({ status: "draft", quest_id: null });
  });

  it("any spelling of the repo path is the same map; repos off the allowlist have none", () => {
    map.addItem(SANDBOX_REPO, { kind: "flow", title: "A", why: "b" });
    expect(map.items(SANDBOX_REPO.toLowerCase().replace(/\\/g, "/") + "/")).toHaveLength(1);
    expect(() => map.items("C:\\elsewhere")).toThrow(/not on the allowlist/);
  });

  it("links connect the right kinds and never loop", () => {
    const { flow, q1, q2, d } = smallMap();
    expect(() => map.link(flow.id, q1.id, "serves")).toThrow(/links a quest to a flow/);
    expect(() => map.link(q1.id, q2.id, "depends_on")).toThrow(/loop/);
    expect(() => map.link(q1.id, q1.id, "depends_on")).toThrow(/itself/);
    expect(() => map.link(q1.id, flow.id, "uses")).toThrow(/quest to a decision/);
    expect(map.links(SANDBOX_REPO)).toHaveLength(4);
    expect(d.kind).toBe("decision");
  });
});

describe("approving the map", () => {
  it("refuses a map with untraceable quests or flows without a check", () => {
    map.addItem(SANDBOX_REPO, { kind: "flow", title: "F", why: "w" });
    map.addItem(SANDBOX_REPO, { kind: "quest", title: "Orphan", why: "w" });
    const s = map.summary(SANDBOX_REPO);
    expect(s.problems.join("\n")).toMatch(/no "how we'll know it works"/);
    expect(s.problems.join("\n")).toMatch(/Orphan" doesn't serve any flow/);
    expect(() => map.approve(SANDBOX_REPO)).toThrow(/isn't ready/);
    expect(store.listQuests()).toHaveLength(0);
  });

  it("posts each quest to the Notice Board, in dependency order, with its why and the flow's check", () => {
    const { q1, q2 } = smallMap();
    expect(map.summary(SANDBOX_REPO)).toMatchObject({ flows: 1, quests: 2, decisions: 1, toPost: 2, problems: [] });
    const { posted } = map.approve(SANDBOX_REPO);
    expect(posted.map((q) => [q.title, q.priority, q.status])).toEqual([["Tip maths", 1, "notice_board"], ["Split form", 2, "notice_board"]]);
    const desc = store.getQuest(posted[1].id).description;
    expect(desc).toMatch(/One page with three inputs/);
    expect(desc).toMatch(/Why: People type the bill here/);
    expect(desc).toMatch(/Serves flow F\d+ "Split a bill"\. How we'll know it works: \$100, 10% tip/);
    expect(desc).toMatch(/Comes after Q\d+ "Tip maths" \(quest #\d+\)/);
    expect(store.getQuest(posted[0].id).description).toMatch(/Uses decision D\d+ "Round down/);
    expect(map.item(q1.id)).toMatchObject({ status: "approved", quest_id: posted[0].id });
    expect(map.item(q2.id).quest_id).toBe(posted[1].id);
    expect(map.links(SANDBOX_REPO).every((l) => l.status === "approved")).toBe(true);
    expect(map.messages(SANDBOX_REPO).at(-1)!.text).toMatch(/Map approved by Vikash: 1 flow, 2 quests, 1 decision\. Posted to the Notice Board: #1, #2/);
    // Nothing changed since: nothing to approve, and nothing posted twice.
    expect(() => map.approve(SANDBOX_REPO)).toThrow(/Nothing to approve/);
  });

  it("after approval the PM can't rescope or delete work on the board; Vikash can remove an item, the quest stays", () => {
    const { q1, flow } = smallMap();
    map.approve(SANDBOX_REPO);
    expect(() => map.updateItem(q1.id, { title: "Bigger" })).toThrow(/already quest #1/);
    expect(() => map.removeItem(q1.id)).toThrow(/Only Vikash/);
    expect(() => map.unlink(q1.id, flow.id, "serves")).toThrow(/Only Vikash/);
    // Editing a flow makes it a draft again, until the next approval.
    expect(map.updateItem(flow.id, { why: "Sharper why" }).status).toBe("draft");
    expect(map.removeItem(q1.id, true).note).toMatch(/Quest #1 stays/);
    expect(store.getQuest(1).title).toBe("Tip maths");
  });
});

describe("live status, next quest, checks and flags", () => {
  it("quests are done when merged; a flow when all its quests are; next follows dependencies", () => {
    const { flow, q1 } = smallMap();
    const { posted } = map.approve(SANDBOX_REPO);
    const live = () => new Map(map.liveItems(SANDBOX_REPO).map((i) => [i.id, i.live]));
    expect(map.view(SANDBOX_REPO).next).toMatchObject({ questId: posted[0].id, why: expect.stringMatching(/Nothing has to come before it.*"Split a bill"/) });

    merge(posted[0].id);
    expect(live().get(q1.id)).toBe("done");
    expect(live().get(flow.id)).toBe("approved");
    expect(map.view(SANDBOX_REPO).next).toMatchObject({ questId: posted[1].id, why: expect.stringMatching(/Everything it depends on is merged/) });

    merge(posted[1].id);
    expect(live().get(flow.id)).toBe("done");
    expect(map.view(SANDBOX_REPO).next).toBeNull();
  });

  it("a done flow is auto-checked once (unless switched off); results and fix proposals", () => {
    const { flow } = smallMap();
    const { posted } = map.approve(SANDBOX_REPO);
    expect(map.queueAutoChecks()).toHaveLength(0);
    posted.forEach((q) => merge(q.id));

    map.setAutoCheck(SANDBOX_REPO, false);
    expect(map.queueAutoChecks()).toHaveLength(0);
    map.setAutoCheck(SANDBOX_REPO, true);
    const [c] = map.queueAutoChecks();
    expect(c).toMatchObject({ flow_id: flow.id, trigger: "auto", status: "queued" });
    expect(map.queueAutoChecks()).toHaveLength(0); // already queued
    expect(map.nextQueuedCheck()!.id).toBe(c.id);

    map.startCheck(c.id);
    expect(map.recordCheckResult(flow.id, "broken", "3 people got $36.66 each")).toMatchObject({ status: "checked_fail", check_note: "✘ 3 people got $36.66 each" });
    map.finishCheck(c.id, true, "1 flow checked", 0.12);
    expect(map.queueAutoChecks()).toHaveLength(0); // handled

    const fix = map.proposeFix(flow.id, { title: "Fix the leftover cent", why: "The flow's check failed" });
    expect(fix).toMatchObject({ kind: "quest", status: "draft", quest_id: null });
    expect(map.summary(SANDBOX_REPO).toPost).toBe(1);
    map.approve(SANDBOX_REPO);
    // The flow got new work, so its old check result no longer holds.
    expect(map.item(flow.id).status).toBe("approved");
  });

  it("a manual check can't target a draft; one open check per target", () => {
    const { flow } = smallMap();
    expect(() => map.queueCheck(SANDBOX_REPO, flow.id, "manual")).toThrow(/draft/);
    map.approve(SANDBOX_REPO);
    const a = map.queueCheck(SANDBOX_REPO, null, "manual");
    expect(map.queueCheck(SANDBOX_REPO, null, "manual").id).toBe(a.id);
  });

  it("the brain's flag goes in the quest log and the PM chat", () => {
    smallMap();
    const { posted } = map.approve(SANDBOX_REPO);
    map.flag(posted[0].id, "The tip can't be negative, but the flow allows it");
    expect(store.listEvents(posted[0].id).at(-1)!.summary).toBe("Map flag: The tip can't be negative, but the flow allows it");
    expect(map.messages(SANDBOX_REPO).at(-1)).toMatchObject({ role: "flag", text: expect.stringMatching(/^Quest #1 \(Q\d+\) "Tip maths": The tip/) });
  });

  it("the board's suggestion and the map's flag list (step 21.6)", () => {
    expect(map.suggestions()).toEqual([]); // nothing posted yet
    const { q1 } = smallMap();
    const { posted } = map.approve(SANDBOX_REPO);
    expect(map.suggestions()).toEqual([{ project: SANDBOX_REPO, next: expect.objectContaining({ questId: posted[0].id }) }]);
    map.flag(posted[0].id, "Rounding rule contradicts the flow");
    expect(map.view(SANDBOX_REPO).flags).toEqual([expect.objectContaining({ questId: posted[0].id, itemId: q1.id, text: "Rounding rule contradicts the flow" })]);
    // Once the quest leaves the Notice Board, the suggestion moves on (here: nothing else is unblocked yet).
    store.updateQuest(posted[0].id, { status: "war_room" });
    expect(map.suggestions()).toEqual([]);
  });

  it("PM chat and check costs count toward today's spend", () => {
    const before = store.spentSince(new Date(0));
    map.addMessage(SANDBOX_REPO, "pm", "hello", 0.2);
    smallMap();
    map.approve(SANDBOX_REPO);
    const c = map.queueCheck(SANDBOX_REPO, null, "manual");
    map.finishCheck(c.id, true, "ok", 0.3);
    expect(store.spentSince(new Date(0)) - before).toBeCloseTo(0.5);
  });
});
