// Turns `git diff` output into per-file pieces for the "Changes" tab (step 14.1). Pure, so it's unit-tested.
// Every line goes through maskSecrets: a diff can contain a token an agent pasted into a file.
import { maskSecrets } from "../store/mask";

export type LineKind = "add" | "del" | "ctx" | "hunk";
export interface DiffLine { kind: LineKind; text: string }
export interface DiffFile {
  path: string;
  oldPath: string | null; // set when renamed
  status: "added" | "deleted" | "modified" | "renamed" | "binary";
  additions: number;
  deletions: number;
  lines: DiffLine[];
  truncated: boolean; // more lines than we show
}

export const MAX_LINES_PER_FILE = 400;
export const MAX_FILES = 100;

/** "a/src/x.ts b/src/x.ts" → the b-side path. Quoted paths (spaces, unicode) are unquoted. */
function pathsFromHeader(header: string): { a: string; b: string } {
  const unq = (s: string) => s.replace(/^"|"$/g, "").replace(/^[ab]\//, "");
  const m = /^(?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(header);
  return m ? { a: unq(m[1]), b: unq(m[2]) } : { a: header, b: header };
}

export function parseDiff(text: string): { files: DiffFile[]; truncatedFiles: number } {
  const chunks = text.split(/^diff --git /m).slice(1);
  const files: DiffFile[] = [];
  for (const chunk of chunks.slice(0, MAX_FILES)) {
    const rows = chunk.split(/\r?\n/);
    const { a, b } = pathsFromHeader(rows[0]);
    const f: DiffFile = { path: b, oldPath: null, status: "modified", additions: 0, deletions: 0, lines: [], truncated: false };
    let inHunks = false;
    for (const row of rows.slice(1)) {
      if (!inHunks) {
        if (row.startsWith("new file mode")) f.status = "added";
        else if (row.startsWith("deleted file mode")) f.status = "deleted";
        else if (row.startsWith("rename from ")) { f.status = "renamed"; f.oldPath = row.slice(12); }
        else if (row.startsWith("rename to ")) f.path = row.slice(10);
        else if (row.startsWith("Binary files")) f.status = "binary";
        if (!row.startsWith("@@")) continue;
        inHunks = true;
      }
      let line: DiffLine | null = null;
      if (row.startsWith("@@")) line = { kind: "hunk", text: row };
      else if (row.startsWith("+")) { f.additions++; line = { kind: "add", text: row.slice(1) }; }
      else if (row.startsWith("-")) { f.deletions++; line = { kind: "del", text: row.slice(1) }; }
      else if (row.startsWith(" ")) line = { kind: "ctx", text: row.slice(1) };
      if (!line) continue; // "\ No newline at end of file", trailing blank
      if (f.lines.length < MAX_LINES_PER_FILE) f.lines.push({ kind: line.kind, text: maskSecrets(line.text) });
      else f.truncated = true;
    }
    if (f.status === "renamed" && !f.oldPath) f.oldPath = a;
    files.push(f);
  }
  return { files, truncatedFiles: Math.max(0, chunks.length - MAX_FILES) };
}
