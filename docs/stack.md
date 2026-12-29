# Stack

All free and open source except Claude Code, which uses Vikash's existing Claude plan (usage limits apply; no extra cost). The versions below are the latest on npm as of 2026-11-23. Exact versions are pinned in `package.json` at install time, and this file gets updated if one has to change.

## Already installed
| Tool | Version | Why |
|---|---|---|
| Node.js | 22.14.0 | Runs the runner, MCP server and Next.js |
| npm | 11.3.0 | Package manager that ships with Node |
| Git | 2.48.1 | Worktrees + branch per quest |
| Claude Code CLI | 2.1.318 | The brain and subagents (`claude -p`), using the existing plan |
| Ollama | 0.30.7 (Vikash's own install; its auto-updater has downloaded 0.40.17, not installed) | Step 18.1: local model for `ask_local`, free (MIT), runs on this PC |
| qwen3:4b (Ollama model) | 359d7dd4bcda, 2.5 GB | Default `ask_local` model (`QUEST_OLLAMA_MODEL` changes it) |

## Planned (installed at the step that needs them)
| Package | Version | Why |
|---|---|---|
| typescript | 5.9.3 | Type safety everywhere. Same as Guild Hall; 7.0.2 (the Go rewrite) isn't proven with Next 16 builds |
| react-dom | 19.3.1 | Required by Next.js |
| @tailwindcss/postcss + postcss | 4.3.5 / 8.5.33 | How Tailwind v4 plugs into Next.js |
| @types/react, @types/react-dom | 19.3.0 | React types |
| Fonts (next/font/google) | n/a | IM Fell English SC, Alegreya Sans, JetBrains Mono: same as Guild Hall; downloaded at build time, served locally |
| Fonts for the Legion room (next/font/google) | n/a (Google Fonts, OFL licence) | Step 20: Cinzel (display, weights 500/700) and Inter (text). Same route as above: downloaded at build time, served locally, no runtime call to Google. No new npm packages for step 20 (`motion` 14.14.0 already here) |
| next | 16.4.6 | App Router UI with server routes to read SQLite |
| react | 19.3.1 | Required by Next.js |
| tailwindcss | 4.3.5 | Fast themed styling |
| motion | 14.14.0 | Card and seal animations (formerly `framer-motion`) |
| better-sqlite3 | 13.2.0 | Simple, fast local SQLite (fallback: built-in `node:sqlite`) |
| @modelcontextprotocol/sdk | 1.32.2 | Official MCP SDK for the stdio task-board server |
| zod | 4.6.7 | Validates MCP tool inputs; the SDK already uses it |
| simple-git | 4.1.0 | Creates and removes worktrees from Node |
| vitest | 5.1.1 | Tests for the sandbox, MCP server and runner |
| tsx | 4.23.15 | Runs TypeScript directly, no build step |
| @playwright/mcp | 0.0.86 (devDependency, exact; pins playwright 1.66.0-alpha-2026-11-18) | Step 15.3: headless browser for the e2e-runner. Apache-2.0 |
| Chromium (Playwright build) | 1255, in `%LOCALAPPDATA%\ms-playwright` | Downloaded with `node node_modules/playwright/cli.js install chromium` (approved by Vikash) |
| @eslint/mcp | 0.3.17 (devDependency, exact) | Step 15.2: ESLint as an MCP tool for the reviewer. Apache-2.0, runs locally, bundles ESLint 10.15.0 |
| @types/better-sqlite3 | 9.6.0 | Types for better-sqlite3 |
| @types/node | 22.20.5 | Types for Node 22 (matches installed Node) |
| @xyflow/react | 13.0.3 (exact) | Step 21.5: draws the project map (React Flow). MIT. v13 has no `colorMode` prop: its dark theme is a `dark` class on a parent |
| @dagrejs/dagre | 3.1.3 (exact; brings @dagrejs/graphlib 4.0.6) | Step 21.5: automatic top-down layout of the map. MIT |

Not installed: `mermaid`. The docs export (21.8) writes the Mermaid diagram as text, which GitHub renders (and VS Code with a free extension), so the package itself isn't needed.

simple-git 4.1.0 installed in step 5.

**Borrowed content (not a package):** 8 agents + 5 skills from [affaan-m/ECC](https://github.com/affaan-m/ECC) (MIT, free), pinned to commit `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (`vendor/ecc/SOURCE_COMMIT`). Picked to fill gaps (security review, test-quality review, cleanup, performance, E2E, code tours) without overlapping our own agents.

Installed so far (step 3): better-sqlite3, @modelcontextprotocol/sdk, zod, typescript, tsx, vitest, @types/*. SQLite engine bundled with better-sqlite3: 3.54.1.
