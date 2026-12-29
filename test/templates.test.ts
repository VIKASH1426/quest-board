import { describe, expect, it } from "vitest";
import { QUEST_TEMPLATES } from "../src/store/templates";

describe("quest templates (16.3)", () => {
  it("the four from the roadmap, with unique ids", () => {
    expect(QUEST_TEMPLATES.map((t) => t.id)).toEqual(["add-tests", "explain-folder", "upgrade-dependency", "security-check"]);
  });

  it("each fits the wizard and says what done looks like", () => {
    for (const t of QUEST_TEMPLATES) {
      expect(t.title.length).toBeLessThanOrEqual(200);
      expect(t.title).toMatch(/<[^>]+>/); // has a placeholder to replace
      expect(t.description).toMatch(/Done when:/);
    }
  });

  it("the upgrade goes through a seal for the install (deny and pause)", () => {
    const t = QUEST_TEMPLATES.find((x) => x.id === "upgrade-dependency")!;
    expect(t.description).toMatch(/request_approval/);
    expect(QUEST_TEMPLATES.find((x) => x.id === "security-check")!.description).toMatch(/security-reviewer/);
  });
});
