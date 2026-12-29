import { describe, expect, it } from "vitest";
import { MAX_LINES_PER_FILE, parseDiff } from "../src/runner/diff";

const sample = [
  "diff --git a/src/math.ts b/src/math.ts",
  "index 1111111..2222222 100644",
  "--- a/src/math.ts",
  "+++ b/src/math.ts",
  "@@ -8,3 +8,3 @@ export function sum(values: number[]) {",
  " export function average(values: number[]) {",
  "-  return sum(values) / (values.length + 1);",
  "+  return sum(values) / values.length;",
  " }",
  "diff --git a/src/new.ts b/src/new.ts",
  "new file mode 100644",
  "index 0000000..3333333",
  "--- /dev/null",
  "+++ b/src/new.ts",
  "@@ -0,0 +1,2 @@",
  "+export const apiKey = \"sk-ant-abcdefghijklmnopqrstuvwxyz\";",
  "+export const x = 1;",
  "\\ No newline at end of file",
  "diff --git a/old name.md b/docs/new name.md",
  "similarity index 100%",
  "rename from old name.md",
  "rename to docs/new name.md",
  "diff --git a/logo.png b/logo.png",
  "Binary files a/logo.png and b/logo.png differ",
  "",
].join("\n");

describe("parseDiff", () => {
  const { files } = parseDiff(sample);

  it("splits per file with status and +/- counts", () => {
    expect(files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ["src/math.ts", "modified", 1, 1],
      ["src/new.ts", "added", 2, 0],
      ["docs/new name.md", "renamed", 0, 0],
      ["logo.png", "binary", 0, 0],
    ]);
    expect(files[2].oldPath).toBe("old name.md");
  });

  it("keeps hunk headers, context, adds and deletes in order", () => {
    expect(files[0].lines.map((l) => l.kind)).toEqual(["hunk", "ctx", "del", "add", "ctx"]);
    expect(files[0].lines[3].text).toBe("  return sum(values) / values.length;");
  });

  it("masks secrets in the diff", () => {
    expect(files[1].lines[1].text).toBe('export const apiKey = "[masked]";');
  });

  it("caps very long files", () => {
    const big = ["diff --git a/x b/x", "@@ -0,0 +1 @@", ...Array.from({ length: MAX_LINES_PER_FILE + 50 }, (_, i) => `+line ${i}`)].join("\n");
    const [f] = parseDiff(big).files;
    expect(f.lines.length).toBe(MAX_LINES_PER_FILE);
    expect(f.truncated).toBe(true);
    expect(f.additions).toBe(MAX_LINES_PER_FILE + 50); // counts stay true even when lines are cut
  });

  it("empty diff → no files", () => {
    expect(parseDiff("").files).toEqual([]);
  });
});
