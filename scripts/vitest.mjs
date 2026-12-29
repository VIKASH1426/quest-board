// Starts Vitest from an uppercase drive letter ("C:\..." not "c:\...").
//
// Why: VS Code can open this folder as "c:\...". Vitest started from there loads itself as "c:\..."
// but resolves test files as "C:\...", so the tests load a second copy of Vitest and fail with
// "Vitest failed to find the runner". Starting from "C:\..." keeps both spellings the same.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const upper = (p) => p.replace(/^[a-z]:/, (d) => d.toUpperCase());
const root = upper(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const cli = path.join(root, "node_modules", "vitest", "vitest.mjs");

const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
