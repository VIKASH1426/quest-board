// Step 16.2: lessons from the QUEST REPORT into the project's docs/plan.md → Learnings.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendLessons, parseLessons } from "../src/runner/lessons";

const report = (lessons: string) => `QUEST REPORT\ndifficulty: bronze\ntests: PASS (8)\nleft to do: nothing\nlessons:\n${lessons}\n`;

describe("parseLessons", () => {
  it("takes at most 2 bullet lines after 'lessons:'", () => {
    expect(parseLessons(report("- vitest needs `npm test`, not npx vitest\n- math.ts is ESM\n- a third one"))).toEqual([
      "vitest needs `npm test`, not npx vitest", "math.ts is ESM",
    ]);
  });
  it("'none', placeholders and a missing section give nothing", () => {
    expect(parseLessons(report("- none"))).toEqual([]);
    expect(parseLessons(report("- <one non-obvious lesson>"))).toEqual([]);
    expect(parseLessons("QUEST REPORT\ntests: PASS")).toEqual([]);
    expect(parseLessons(null)).toEqual([]);
  });
  it("masks secrets", () => {
    expect(parseLessons(report("- the api_key=abcdef123456 lives in .env"))).toEqual(["the api_key=[masked] lives in .env"]);
  });
});

describe("appendLessons", () => {
  const project = (plan: string | null) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "quest-lessons-"));
    if (plan != null) { mkdirSync(path.join(dir, "docs")); writeFileSync(path.join(dir, "docs", "plan.md"), plan); }
    return dir;
  };
  const read = (dir: string) => readFileSync(path.join(dir, "docs", "plan.md"), "utf8");

  it("adds to the end of an existing Learnings section, before the next heading", () => {
    const dir = project("# Plan\n- [x] step\n\n## Learnings\n- old lesson\n\n## Later\n- idea\n");
    expect(appendLessons(dir, 7, ["new lesson"])).toEqual(["new lesson"]);
    expect(read(dir)).toBe("# Plan\n- [x] step\n\n## Learnings\n- old lesson\n- new lesson (quest #7)\n\n## Later\n- idea\n");
  });

  it("creates the section if missing, skips duplicates, keeps CRLF files CRLF", () => {
    const dir = project("# Plan\r\n- [ ] step\r\n");
    appendLessons(dir, 3, ["a lesson"]);
    expect(read(dir)).toBe("# Plan\r\n- [ ] step\r\n\r\n## Learnings\r\n- a lesson (quest #3)\r\n");
    expect(appendLessons(dir, 4, ["a lesson"])).toEqual([]); // already there
  });

  it("does nothing for a project without docs/plan.md", () => {
    expect(appendLessons(project(null), 1, ["x"])).toEqual([]);
  });
});
