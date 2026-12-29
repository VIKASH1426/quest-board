# Architecture

```
Quest Board UI (Next.js, 127.0.0.1) ──► SQLite (data/quests.db)
                                          ▲            ▲
                   task-board MCP (stdio) ┘            │ events
                          ▲                            │
Runner (Node) ── spawns ─► claude -p (brain, Sonnet by default)
   │ git worktree per quest     ├─ quick-fixer (Haiku)
   ▼                            ├─ implementer (Sonnet)
 allowlisted repos              ├─ test-runner (Haiku)
                                └─ reviewer (Sonnet)
```

**How the parts connect:**
- The UI reads and writes SQLite directly. It's the only thing Vikash touches.
- The runner polls SQLite for work.
- The runner spawns the brain (`claude -p`) inside a per-quest git worktree.
- The brain talks back to the database only through the task-board MCP server (stdio), so every write is validated.
- The runner also parses the brain's JSON stream into `events`.
- **Product manager (step 21):**
  - The UI server spawns `claude -p --resume` (the PM, prompt `prompts/pm.md`) in the project folder, one run per chat message, and streams the reply to the page.
  - The PM drafts the **project map** through map-only MCP tools.
  - Vikash approves the map in the UI, which posts its quests.
  - The runner also runs **PM checks** on a temporary checkout of main.
  - The map is written into the project's `docs/` on a quest branch.

## Data model (SQLite)

**quests**
- `id`, `title`, `description`, `repo_path`, `priority`
- `status`: `notice_board | war_room | awaiting_seal | ready | on_quest | trial | completed | fallen`
- `difficulty`: `bronze | silver | gold`
- `plan`, `assigned_agent`, `parent_id`
- `session_id`, `worktree_path`, `branch`
- `attempts`, `review_loops`
- `budget_extra_usd` (schema v3; added by "Raise budget")
- `needs_browser` (schema v6; the runner starts the dev server and the e2e-runner gets Playwright)
- `created_at`, `updated_at`

**events** (the quest log)
- `id`, `quest_id`, `ts`
- `agent`: `brain` or a subagent name, from `parent_tool_use_id`
- `type`: `plan | delegate | tool_call | result | error | approval | status_change`
- `summary`, `cost_usd_est`, `duration_ms`
- `tokens_in`, `tokens_out`, `tokens_cache_read`, `tokens_cache_write` (schema v4; only on the lines that carry est. cost)

**projects** (schema v2): projects founded from the UI
- `id`, `name`, `path`, `what`, `who`, `done`, `commit_sha`
- `status`: `awaiting_seal | sealed`; sealed ones join the allowlist
- `first_quest_id`, `created_at`, `sealed_at`

**schedules** (schema v5)
- `id`, `title`, `description`, `repo_path`, `difficulty`
- `every`: `daily | weekly`, `weekday` (0 = Sunday), `hour` (local)
- `enabled`, `last_run_at`, `last_quest_id`, `created_at`

**approvals**
- `id`, `quest_id`
- `kind`: `plan | action`
- `details`, `allowed_tool_rule`
- `status`: `pending | approved | denied`
- `reason`, `decided_at`

**The project map** (schema v7, step 21; rules in `src/store/map.ts`). `project` = the repo path as the allowlist spells it.
- **map_items**: `id`, `project`, `kind` (`flow | quest | decision`), `title`, **`why`** (required), `details`, `acceptance` (flows: "how we'll know it works"), `status` (`draft | approved | done | checked_ok | checked_fail`), `quest_id` once posted, `check_note`, `checked_at`
- **map_links**: `from_id`, `to_id`, `kind` (`serves` quest → flow, `uses` quest → decision, `depends_on` quest → quest), `status` (`draft | approved`)
- **pm_sessions**: per project: the PM's Claude `session_id`, `last_activity`, `auto_check`, `export_quest_id`
- **pm_messages**: the PM chat (`vikash | pm | flag | check | note`), with `cost_usd_est` on PM replies
- **pm_checks**: queued and finished PM checks (`flow_id`, or null for the whole project), with cost
- `projects.discuss_first`: found a project and talk to the PM before any quest is posted

## Task-board MCP tools
`list_quests`, `get_quest`, `create_quest`, `update_quest`, `assign_quest`, `add_log`, `request_approval`, `complete_quest`. Each validates its input (zod) and only allows valid status transitions.

Map tools (step 21, `src/mcp/map-tools.ts`). Which ones a run gets depends on how the server is started:
- **PM run** (`QUEST_PM_PROJECT`): only `map_get`, `map_add_flow`, `map_add_quest`, `map_add_decision`, `map_update_item`, `map_link`, `map_unlink`, `map_remove_item`, `map_check_result`, `map_propose_fix`, all for that one project. Everything it writes is a draft. No quest tools at all.
- **Brain run** (`QUEST_ID`): the quest tools plus `map_get` and `map_flag` (its own quest only). The brain can't change the map.
- **Interactive**: everything.
- No tool approves the map. Only Vikash does, in the UI.

## Runner
- Polls for `war_room` (plan) and `ready` (execute) quests. Up to 2 at once (step 18.3), one per repo.
- Creates a worktree on branch `quest/<id>`.
- Spawns `claude -p` with:
  - the brain prompt
  - `--output-format stream-json --verbose`
  - `--max-turns`, `--allowedTools`, `--mcp-config`
- Parses the stream into `events` and stores `session_id`.
- Handles timeout, 1 retry, and `--resume` after approval.
- On startup, marks orphaned `on_quest` quests as interrupted.

## Agents
Agent files live in `~\.claude\agents\`, so they're shared with every project and show in Guild Hall's Party:
- quick-fixer (Haiku, Scout)
- implementer (Sonnet, Knight)
- test-runner (Haiku, Scout)
- reviewer (Sonnet, Knight)

Recruited from ECC (affaan-m/ECC, MIT), edited for this guild (house rules: no installs or `npx` downloads, no commits, no questions in headless runs):
- planning: code-explorer (Sonnet, read-only), planner (Opus, Archmage, Gold only)
- Silver specialists: code-simplifier, refactor-cleaner, performance-optimizer, e2e-runner (all Sonnet)
- Trial: security-reviewer, pr-test-analyzer (Sonnet)

Our own addition: scribe (Haiku, Scout) writes `docs/` only, with no Bash. It does the first quest of a founded project.

The brain prompt is in `prompts/brain.md` in this repo.

## The Legion room (presence, step 20)
A read-only view of the agents at work (`/legion`). It never changes how the runner or agents behave.

```
events table + quests + approvals ─┐
runner-state.json (running list) ──┤  src/presence/source.ts (server, read-only; cleans every event)
                                   ▼
          GET /api/legion/stream (SSE: snapshot, then events + world once a second)
                                   ▼  EventSource in the browser
          reducer.ts (pure) ── true state per agent per quest ("posts")
                                   ▼
          queue.ts (pure) ── one display lane per soldier: minimum display times, no flicker
                                   ▼
          components/legion/ ── stage, soldiers (motion), side panel, list view, skins
```
- **`src/presence/`** is browser-safe except `source.ts` and `skin-files.ts` (they read files). Nothing there imports the store at runtime.
- **Cleaning** (`activity.ts`): file names only, commands cut to 3 words, subagent reports reduced to their status and RESULT/VERDICT, plan text and cost lines dropped, everything through `maskSecrets()`. It runs on the server before sending, and again in the reducer (it's idempotent).
- **Reducer** (`reducer.ts`): `delegate` → the subagent rises; `tool_call` → working with an activity; subagent `result` → returning (bubble from PASS/APPROVE) or fallen; `Run ended` / runner failure lines → returning or fallen; the quest leaving the running list → returning; a pending approval on an `awaiting_seal` quest → its last subagent kneels (none yet → the seal shows on the Throne). Selectors give the Warden's state, Orders, battlegrounds and echoes.
- **Demo mode** (`demo.ts`) feeds scripted event rows and world updates, timestamped as they play, through the same reducer.
- **Skins** (`skins.ts`, `skin-files.ts`, `/api/legion/skins`): `public/skins/<id>/skin.json` + images; see `docs/skins.md`.

## Decisions
- **2026-11-23 · Docs in `docs/`, `CLAUDE.md` at root.** The global CLAUDE.md asks for `docs/`. Claude Code auto-loads `CLAUDE.md` only from the project root.
- **2026-11-23 · Brain = Claude Code CLI (`claude -p`), not the API/SDK.** It uses the existing Claude plan with no API key or extra cost, and subagents, worktrees, `--resume` and `--allowedTools` come built in.
- **2026-11-23 · "Deny and pause" approvals.** We don't keep a process blocked waiting for a human. The run ends, and approval resumes the session with one extra allowed rule. This survives restarts and never holds an open tool call for hours.
- **2026-11-23 · SQLite via `better-sqlite3`.** It's a single local file with no server, and its synchronous API is simple. Fallback if the native build fails on Windows: Node's built-in `node:sqlite`.
- **2026-11-23 · MCP over stdio.** No network port means nothing else on the machine (or network) can call it.
- **2026-11-23 · `motion` instead of `framer-motion`.** It's the same library under its current name.
- **2026-11-23 · zod for validation.** The MCP SDK already depends on it.
- **2026-11-23 · `tsx` runs the runner and MCP server.** TypeScript runs with no build step.
- **2026-11-23 · Agent files are mastered in this repo's `agents/`** and copied to `~\.claude\agents\` on install, so they're versioned alongside the brain prompt that depends on them.
- **2026-11-23 · Worktrees live in `~\Projects\.quest-worktrees\<repo>\<quest-id>`.** They sit outside the repo, so the repo's own tooling never sees them, and in one place for cleanup.
- **2026-11-23 · Quest text goes to `claude -p` via stdin.** The variadic `--allowedTools` swallows a trailing prompt, and stdin also avoids Windows quoting problems.
- **2026-11-23 · No `isolation: worktree` on `implementer` (approved).** The runner already gives each quest its own worktree. A second, nested worktree would put the implementer's edits on a different branch, so `test-runner` and `reviewer` wouldn't see them without an extra merge step.
- **2026-11-23 · Sandbox at `~\Projects\quest-sandbox`.** The deliberate typo is in a doc comment ("Retruns"), so it breaks no test. The deliberate bug is `average()` dividing by `length + 1`.
- **2026-11-23 · One npm package at the repo root.** The store, MCP server, runner and UI share `src/store/`, which is simpler than a monorepo.
- **2026-11-23 · `QuestStore` holds all the rules** (transitions, masking, allowlist, tool-rule checks). The MCP server, runner and UI are thin layers over it, so the rules can't be skipped by one caller. SQL `CHECK` constraints repeat the enums as a second guard.
- **2026-11-23 · Added `quests.report` column.** `complete_quest(passed)` stores the brain's report and leaves the quest in `trial` ("Trial complete, awaiting your merge"). Only Vikash moves a quest to `completed`, and the MCP server refuses `status=completed`.
- **2026-11-23 · MCP server scoped by `QUEST_ID`.** The runner sets it so a brain run can only change its own quest and its sub-quests. With no `QUEST_ID` (interactive use) it has full access.
- **2026-11-23 · Approved tool rules must be exact.** The format is `Tool(args)`, with no wildcards and a single line, because they're added verbatim to `--allowedTools`.
- **2026-11-23 · Allowlist from `.env` via `process.loadEnvFile`** (built into Node, no `dotenv`). If `.env` is missing, only the sandbox is allowed. `.env.example` is the template.
- **2026-11-23 · SQLite in WAL mode with a 5s busy timeout.** The UI, runner and MCP server can all use the DB at once without "database is locked" errors.
- **2026-11-23 · UI reads SQLite through `QuestStore` in Next API routes** (`/api/quests`, `/api/quests/[id]`, `/api/repos`). The browser never touches the DB, so the same rules apply as for MCP. The board polls every 2s; the quest page polls every 1.5s for events newer than the last one it has (`?after=`).
- **2026-11-23 · Manual moves are limited** (`MANUAL_MOVES`): Notice Board ↔ War Room, Abandon, Revive, and Mark merged (Trial → Completed). Runner and brain moves such as On quest can't be made by hand.
- **2026-11-23 · Buttons instead of drag-and-drop** for moving cards. They're fully keyboard-accessible with no drag library. The wizard uses native `<dialog>`, which gives a focus trap and Esc for free.
- **2026-11-23 · UI design:** Guild Hall's tokens and fonts as-is (one world). The single bold element is parchment notes pinned with wax tacks, slightly tilted, that glide between columns (Motion `layoutId`). Medals have shape + text (● Bronze, ◆ Silver, ★ Gold), and the class glyphs are arrow (Scout), shield (Knight) and star (Archmage), so colour is never the only signal.
- **2026-11-23 · Port 4322** (Guild Hall uses 4321), bound to `127.0.0.1`.
- **2026-11-23 · TypeScript 5.9.3, not 7.** This matches Guild Hall, and Next 16's build is proven with it.
- **2026-11-23 · Brain isolation = `--setting-sources project,local` + `--agents` built from `agents/*.md`.** This keeps personal hooks and plugins out and pins the party to this repo's version. The global CLAUDE.md still loads (`--safe-mode` breaks agents and MCP; `--bare` needs an API key), so the brain prompt says Quest Board rules win.
- **2026-11-23 · Per-run files in `data/runs/<id>/`** (mcp.json with `QUEST_ID`/`QUEST_DB`, agents.json), written with `JSON.stringify` so Windows paths are escaped correctly.
- **2026-11-23 · Permissions per phase.** Planning gets read, git-read, Agent and board tools only. Executing adds `Edit(./**)`, `Write(./**)` and test commands. Approved action rules are added verbatim. `--disallowedTools` blocks web, PowerShell, push, install and `rm -rf` outright.
- **2026-11-23 · The runner commits, not the brain.** After an execution run, all changes are committed on `quest/<id>` as "Quest Board <quest-board@localhost>", so the brain never needs `git commit`.
- **2026-11-23 · Run outcome rules** (`Runner.settle`):
  - plan run must end in awaiting_seal; execute run in trial or awaiting_seal
  - max turns or the review cap (more than 3 reviewer calls) → awaiting_seal
  - usage limit → pause the queue
  - otherwise a failure: 1 retry (resuming the session), then fallen
- **2026-11-23 · `sealDecision`:** plan approved → ready; plan rejected → war_room (re-plan with the reason); action approved or denied → ready (resume with the decision). Used by `scripts/seal.ts` now and by the UI in step 6.
- **2026-11-23 · Delegations are logged from the stream** (the real `Agent` call). In scoped runs, `assign_quest` only sets `assigned_agent`, so nothing is logged twice. The runner also sets `assigned_agent` on each delegation so avatars light up.
- **2026-11-23 · Pre-existing failures** (failing on the base branch, outside scope) don't block "passed"; they're listed in the report.
- **2026-11-23 · Seal UI** (`components/SealPanel.tsx`, `POST /api/approvals/[id]` → `sealDecision`):
  - plans can be edited before sealing
  - a denial requires a reason, which the brain reads on resume
  - seal = wax stamp + sparks; deny = the scroll splits in two
  - reduced motion turns both into fades
- **2026-11-23 · "Needs your attention"** (awaiting_seal with no pending request) shows an "Accept into the Trial" button on the quest page. The API refuses it while a request is pending.
- **2026-11-23 · Approved rule vs deny list:** `disallowedTools(approvedRules)` removes only the deny patterns that cover an approved command.
- **2026-11-23 · Stuck detection by stream silence.** Any stream line counts as activity. Silence for 5 min (`QUEST_STUCK_MS`) logs "Lost in the dungeon"; 10 min kills the run as a failure (retry once, then fallen). Activity resuming logs "Found the way out". The UI flags a quest as lost when its last event says so, or when it's on_quest while the runner heartbeat is stale.
- **2026-11-23 · Runner state file** (`data/runner-state.json`, written atomically via temp + rename) holds the heartbeat, the current quest, and the usage-limit pause (30 min, `QUEST_PAUSE_MS`). The UI reads it (`GET /api/runner`), and "Resume now" sets `resumeRequested` (`POST /api/runner`). A file was chosen over a DB table because it's runner-local, ephemeral state, not quest history.
- **2026-11-23 · A usage limit doesn't use up a quest's retry.** It's not the quest's fault.
- **2026-11-23 · Stats come only from `events`** (`src/store/stats.ts`), so they can always be checked with raw SQL (`scripts/check-stats.ts`). The definitions are in the code comments and the Guild report page.
- **2026-11-23 · est. cost per class, not per agent.** Claude Code only reports cost per model. Each run writes one `est. cost: <model>` line per model, and "Run ended" carries no cost when a breakdown exists, so nothing is counted twice.
- **2026-11-23 · Misrouted** = the implementing agent doesn't match the difficulty (Bronze→quick-fixer, Silver→implementer, Gold→brain).
- **2026-11-23 · Borrowed agents/skills from ECC (affaan-m/ECC, MIT) are staged in `vendor/ecc/`**, pinned to one commit (`SOURCE_COMMIT`), unmodified. They're reviewed and trimmed there first, and only copied to `~\.claude` after Vikash approves each file's exact text, so we can always diff against upstream.
- **2026-11-23 · 8 ECC agents joined the party** (Vikash's choice). Master copies are in `agents/` (edited), originals in `vendor/ecc/`. Edits: "Use PROACTIVELY" removed so Claude doesn't call them unprompted; the planner runs only when asked by name (Opus is expensive); e2e-runner is Playwright-only (its other options needed a global install or a paid Vercel key); refactor-cleaner reports instead of committing; a shared "House rules" block on each.
- **2026-11-23 · Specialists count as correct routing for Silver** (`ALSO_OK` in `stats.ts`), not Bronze or Gold. security-reviewer and pr-test-analyzer run in the same Trial round as reviewer, so they don't add review loops (the cap still counts `reviewer` calls only).
- **2026-11-23 · E2E runs use `npx --no playwright test`.** `npx --no` refuses to download a package that isn't installed (checked: "npx canceled due to missing packages"), so allowing it can't become a hidden install.
- **2026-11-23 · S20 safety-guard dropped.** It's advisory only (its own text says nothing blocks). Real deny rules in settings.json are enforced by Claude Code instead.
- **2026-11-23 · New projects are created by code, not an agent.** The steps (mkdir, `git init -b main`, `.gitignore`, docs skeleton, first commit) never need judgement. Code is repeatable, testable, free, and needs no broad `Bash(git …)` permission. The judgement part (turning Vikash's answers into real docs and a stack) is a normal quest for the `scribe`.
- **2026-11-23 · Second allowlist source: sealed projects (approved by Vikash).** The `.env` list still works. A project that Quest Board created itself is allowed only after Vikash clicks Seal in the UI. Safe because we created the folder, so it holds no foreign hooks or MCP config (the reason for rule 6). The seal is UI-only: no MCP tool can create or seal a project, so the brain can't allow itself new repos. `QuestStore.isRepoAllowed` is the single check for quest creation and runs.
- **2026-11-23 · Projects live only in `~\Projects\<name>`** (`QUEST_PROJECTS_ROOT` overrides it for tests). The name must be 3-50 lowercase letters, digits or dashes, not starting or ending with a dash (`PROJECT_NAME` in `src/projects/found.ts`), so it can't contain `..`, slashes or a drive. An existing folder is refused, never reused. If creation fails halfway, only the folder this call just created is removed.
- **2026-11-23 · scribe on Haiku with no Bash.** The stack is decided in the brain's plan, which Vikash seals; the scribe only writes it down, so the cheap model is enough. Without Bash it can't run or install anything. A docs-only diff gets `reviewer` alone in the Trial (no tests to run). It counts as correct routing at Bronze and Silver (`ALSO_OK`).
- **2026-11-23 · The first quest lands on the Notice Board, not the War Room.** Planning uses Claude usage, so Vikash decides when it starts.
- **2026-11-23 · Quest budgets (step 13.1).** Base budget by difficulty (Bronze $0.50, Silver $1.50, Gold $4, unknown $0.75; env `QUEST_BUDGET_BRONZE/SILVER/GOLD/PLAN`). It covers the whole quest, planning included, because what matters is what a quest costs in total. Each run gets `--max-budget-usd` = budget minus spent so far; a planning run is also capped at the planning budget. Less than $0.05 left → the run isn't started.
- **2026-11-23 · Over budget → Awaiting your seal, not Fallen, and no retry.** Retrying would only spend more; it's a judgement call whether the quest is worth more. **Raise budget and continue** (UI only, `QuestStore.raiseBudget`) adds one more base budget (schema v3 `quests.budget_extra_usd`) and returns the quest to Ready (plan sealed) or the War Room (not yet). The next run's prompt says "continue where you stopped". The state machine gained ready → awaiting_seal for the before-the-run case.
- **2026-11-23 · Effort per role (step 13.2).** The brain runs at `--effort medium` (plan and execute) and `high` once a quest is Gold. quick-fixer, test-runner and scribe get `effort: low` in the `--agents` JSON (`SUBAGENT_EFFORT` in `src/runner/agents.ts`); the rest inherit the run's effort. It's set in the runner, not in the agent files, so it's a Quest Board cost policy and the `~/.claude/agents` copies stay identical to `agents/`. An `effort:` line in an agent file still wins.
- **2026-11-23 · Tokens on the existing cost lines (step 13.3), not a new runs table.** Each run already writes one "est. cost: <model>" event per model; schema v4 adds four token columns to `events`, filled on those lines. Stats stay "only from `events`", so `check-stats.ts` can still compare against raw SQL.
- **2026-11-23 · Daily budget (step 13.4).** `QUEST_DAILY_BUDGET` (default $5) over all quests, counted from local midnight. It's checked before starting a run, never mid-run (cutting a run off wastes what it already spent). Reached → the queue pauses (`paused.kind = "daily"`) until local midnight, with the reason in the existing banner; it only pauses when there's work waiting. "Resume now" on a daily pause sets `dailyOverride` = today in the state file, so the runner doesn't re-pause on its next tick.
- **2026-11-23 · Usage on screen (step 13.5).** Cards and the quest page show est. spend against the quest budget; the board shows today's est. spend against the daily budget (a native `<meter>`). It also shows real plan usage (5-hour and weekly %) as last seen in a run's `rate_limit_event`, labelled with its time, because it only updates when a run happens. That replaces the earlier belief that plan usage could only be seen with `/usage`.
- **2026-11-23 · Cost report definitions (step 13.6).** *Finished* = passed the Trial ("Trial complete") or merged; its cost is the quest's whole cost, any week, because a quest planned last week and finished this week still cost all of it. *Wasted* = all cost of quests that fell, plus (for quests that didn't fall) the run before each "Retrying once" and each planning run whose plan was torn up. A run counts once. A run's cost = its "Run ended" line plus the per-model lines after it. *Cache hit rate* = cache-read tokens / (fresh + cache read + cache write) input tokens, from 13.3 data only. `check-stats.ts` re-derives each one in plain SQL.
- **2026-11-23 · Junk reads denied (step 13.7).** Every run denies `Read` of `node_modules`, `dist`, `build`, `.next`, `coverage` (at any depth) and lock files (npm, pnpm, yarn, bun). They're big, generated, and say nothing a quest needs; `package.json` still says which versions are wanted. Trade-off: a project that keeps real source in a `build/` folder can't be read there; the brain can ask for an exact `Read(...)` rule, and approving it drops only the matching deny (deny beats allow).
- **2026-11-23 · Changes tab = three-dot diff (step 14.1).** `git diff base...quest/<id>` shows only what the quest branch added since it split off, so later commits on main don't show up as quest changes. Committed work only (the runner commits after each run). Every line is masked; files are capped at 400 lines and 100 files so a huge generated diff can't freeze the page.
- **2026-11-23 · Merge button (step 14.2).** Merging is Vikash's decision, so it only happens on his click: `git merge --no-ff` of `quest/<id>` into the base branch of *his* copy, with his git identity. It refuses (touching nothing) when his copy has uncommitted tracked changes or isn't on the base branch, and while the runner is working on that quest (the runner commits after the brain finishes). A conflict is undone with `git merge --abort` and the files are named. Actions that combine git and the store live in `src/actions.ts`; the API stays thin.
- **2026-11-23 · Request changes (step 14.3).** From Trial complete, Vikash's comment is logged ("Changes requested: …") and the quest goes trial → ready (new transition). The runner resumes the same session, so the brain keeps its context, and the prompt carries the comment only if it's newer than the last run. It's Vikash's own text, so it's an instruction, not fenced as data. Cap: 2 requests per quest (`MAX_CHANGE_REQUESTS`), separate from the review-loop cap; after that he merges, rejects or finishes it himself. The run uses what's left of the quest budget.
- **2026-11-23 · Cleanup (step 14.4).** Abandon (Vikash's reject) removes the worktree and force-deletes the branch: he chose to throw that work away, and the UI asks first. Merge / Mark merged use the safe `git branch -d`, so a branch git doesn't see as merged is kept and the log says so. Only Vikash's moves clean up; a quest the runner marks Fallen keeps its worktree for debugging. Cleanup never undoes the status move; problems are logged. Manual-move rules moved from the API route into `src/actions.ts`.
- **2026-11-23 · Remove a project (step 14.5).** Removing deletes the `projects` row, so the project leaves the allowlist; its finished quests stay as history. Refused while any quest for that repo is active. Deleting the folder is opt-in and needs the project's name typed (checked server-side), and only the exact folder Quest Board created (`<projects root>/<name>`) can be deleted, after removing its quests' worktrees. New page: `/projects`.
- **2026-11-23 · ESLint MCP for the reviewer only (step 15.2).** `@eslint/mcp` is a devDependency of this repo (pinned 0.3.17) and runs with `node.exe` from our `node_modules`: no `npx`, so nothing downloads mid-run. It's an inline `mcpServers` entry on the reviewer in the `--agents` JSON, added only for execute runs whose worktree has a flat `eslint.config.*` (its bundled ESLint 10 can't read old `.eslintrc` files). The reviewer's hint to use it is appended at run time, so `agents/reviewer.md` stays identical to the `~/.claude` copy. Trade-off: the project's own ESLint version isn't used; plugins resolve from the worktree's `node_modules`.
- **2026-11-23 · Context7 (15.1) parked for Vikash.** It's a free tier of an outside service (1,000 calls a month) that receives library names and lookup questions, so per the rules its limits go to Vikash before use.
- **2026-11-23 · Runner checks are a second gate, not a replacement (step 16.1).** CLAUDE.md says every code change goes to test-runner then reviewer, so the brain's Trial is unchanged; the runner's own `npm run test/typecheck/lint` run after it, cost no usage, and catch a wrong "passed". Failures are compared with the base commit (a temporary detached worktree, never Vikash's copy; results cached in `data/runs/base-checks/`), so a pre-existing failure never triggers a paid fix run. Only new failures go back, as fenced tool output. Cap 2 rounds (`MAX_CHECK_ROUNDS`). Scripts run with `CI=true` so test runners don't wait in watch mode.
- **2026-11-23 · Project memory in the project's own docs (step 16.2).** Lessons go into the project's `docs/plan.md` → Learnings, written by the runner (code, not an agent) just before its commit, so they're part of the quest diff Vikash reviews and merges, and every later quest reads them (the brain reads `docs/`). Max 2 per quest, one line each, masked, duplicates skipped. Projects without `docs/plan.md` are left alone.
- **2026-11-23 · Quest templates are just wizard text (step 16.3).** A template fills the title, description and a difficulty guess, with `<placeholders>` to replace; the quest then goes through the normal plan → seal → Trial flow, so templates can't skip any rule. Kept as data in `src/store/templates.ts`.
- **2026-11-23 · Queue order (step 17.1).** Priority stays the one ordering key (1 first, then oldest), and can only change while a quest is queued (Notice Board, War Room, Ready). The board's "Next up" uses the runner's own rule: War Room (planning) before Ready (execution), then priority, then id.
- **2026-11-23 · Schedules post, they don't run (step 17.2).** A due schedule creates a quest on the Notice Board, the same rule as a founded project's first quest: planning uses Claude usage, so Vikash starts it. The runner checks each tick (free, even while paused). Missed slots catch up with one quest, not one per slot, and nothing new is posted while the last one sits untouched. Schedules are UI-only (no MCP tool), so the brain can't schedule its own work, and the repo must still be on the allowlist when it posts.
- **2026-11-23 · Notifications from the board tab (step 17.3).** The browser's own Notification API: free, no install, no server push, so they only work while a board tab is open (even in the background). Turned on by a click (browsers require one before asking). What's announced is decided by a pure function comparing two polls, so the first load never fires and nothing repeats. The on/off choice and "already warned today" live in this browser's localStorage (convenience only, wrapped so blocked storage can't break the board).
- **2026-11-23 · Search with SQL LIKE (step 17.4).** A personal board has hundreds of quests, not millions, so `LIKE` with an escape character is enough (no full-text index). The repo filter runs after the query because repo paths are compared normalised. Results are capped at 100, newest first, and the filters live in the URL so a search can be bookmarked.
- **2026-11-23 · XP is derived, not stored (step 18.4).** XP, levels and badges are computed from the same quest-log stats as the party page, so they can't drift and every point traces back to events. Rewards favour finished quests and clean work and take a little off for review loops and denied actions, nudging toward the behaviour we want rather than raw activity.
- **2026-11-23 · ask_local for the brain only (step 18.1, approved).** A separate stdio MCP server (`local-llm`) with one tool that calls Ollama's `/api/generate` on localhost (any other host is refused). It's in the run's `--mcp-config` only when Ollama answers with the model (checked each run, 2 s max), and only the brain can use it: every subagent has a fixed `tools` list. Answers are labelled "may be wrong" and the brain prompt limits it to summaries and explanations, never code or decisions. Tests use a fake Ollama so they never depend on it running.
- **2026-11-23 · Cold resume: measured, not built (step 13.8).** After the 1-hour prompt cache expires, `--resume` re-writes the conversation to the cache (measured 5.7× a warm resume). A "fresh session with a short hand-off" would avoid that but loses the brain's context, so it isn't built until real quests show cold resumes cost enough; the per-run cache-write tokens (13.3) make that visible. Vikash decides.
- **2026-11-23 · Browser checks (step 15.3, approved).** Opt-in per quest ("Needs a browser", schema v6). For execute runs the runner starts the project's `npm run dev` on a free port (both PORT and `--port`, since frameworks differ) and stops the whole process tree afterwards, even on errors. Only the e2e-runner gets Playwright (inline `mcpServers`): headless, in-memory profile, Chromium, `--allowed-origins` limited to that one localhost port, snapshots in the run folder, and an explicit safe tool list without the run-any-code tools. If the server doesn't start, the run continues without browser checks and the report must say so. Pinned `@playwright/mcp` 0.0.86, which itself pins a Playwright alpha; upgrade deliberately.
- **2026-11-23 · Concurrency 2, one run per repo (step 18.3, approved).** The loop keeps up to `QUEST_CONCURRENCY` runs going (capped at the approved 2 in code). Two runs never share a repo: worktrees of one repo share git's lock files, and the base-check worktree (16.1) is per repo. Each run already had its own worktree, MCP server process (scoped by `QUEST_ID`), stuck watchdog and dev-server port, so nothing else is shared. The runner state lists every running quest. The daily budget and the usage-limit pause still apply to new starts; a run that's going is never cut off.
- **2026-11-23 · Ran the NEW-PROJECT skill without its pauses.** Vikash asked for no stops except the stop gates. The pasted brief answers the skill's questions.
- **2026-11-24 · Legion presence is computed from what the runner already writes (step 20, design approved).** The Next server reads the `events` table and the runner state file; the runner, agents, routing, approvals and schema are untouched. Server-Sent Events (`/api/legion/stream`) run inside the existing Next server on 127.0.0.1, so no new listener. One read per second per open room is cheap (WAL readers don't block writers).
- **2026-11-24 · True states in a pure reducer, pacing in the browser.** The server sends states as they happen; the minimum display times (rise 1.2 s, march 1.8 s, work 1.5 s, return 1.2 s) live in a separate pure queue in the browser. Both are unit-tested, and demo and live share one code path. The queue fills in skipped steps (idle → working plays rise and march), updates activity text in place, caps its backlog at 6, and skips the walk home when a soldier finishes and then kneels on the same quest.
- **2026-11-24 · Privacy by cleaning on the server.** Events are cleaned before they leave the server (file names only, short commands, report status only, masked), so file contents and paths never reach the browser. Repo paths still go along with quests (the board already shows them).
- **2026-11-24 · Kneeling = the last subagent on the quest.** Approvals are requested by the brain after subagents finish, so the last one that worked on the quest kneels at its battleground; with nobody yet (a plan approval) the seal shows on the Throne. Clicking it opens the existing `SealPanel`, which calls the existing `/api/approvals/[id]`.
- **2026-11-24 · Soldier names and silhouettes.** Flicker, Sentry (Haiku, swift), Bastion, Arbiter (Sonnet, knight) and the Warden (the brain) are named; any other agent gets a silhouette by model (Haiku swift, Sonnet knight, Opus warden-style) and an original name from a fixed list, picked by a hash of its name with collisions resolved in sorted order, so it's the same every load. The side panel shows the real model; nothing says the brain is Opus (it runs Sonnet).
- **2026-11-24 · The roster is read from `agents/*.md` frontmatter by the presence source,** not through the runner's `loadAgents()`: importing that module made the UI build trace the whole project. Only `name:` and `model:` are read. Never `~/.claude`.
- **2026-11-24 · Cost in the side panel is the quest's.** Cost is logged per run and model, not per agent, so a soldier shows "quest est. cost so far", labelled as such.
- **2026-11-24 · Legion settings in localStorage.** Active skin, renamed soldiers and sound are per-browser preferences (wrapped in try/catch), so Part A needs no database change. Sound is off by default and synthesised with Web Audio (no files).
- **2026-11-24 · Skins render through `<img>` only, plus a validator.** Browsers don't run scripts or load external resources from an SVG shown via `<img>`; "Validate skin" also rejects `<script>`, `<foreignObject>`, `on…=`, `javascript:` and non-`#` links, and drops those images. A missing state falls back to idle, a missing agent to the built-in silhouette, a broken `skin.json` to the default skin with a notice. The server reads only `public/skins/<[a-z0-9-]+>/` and plain image names.
- **2026-11-24 · One fixed 1120×520 stage scaled with `transform: scale()`** (the mockup's size), so positions stay simple; up to 3 battlegrounds are drawn, more are in the list view. Only `transform` and `opacity` are animated; glows are static gradients with opacity pulses. Background effects pause when the tab is hidden; reduced motion drops smoke and embers and moves soldiers with a fade.
- **2026-11-24 · Part B built on its own branch and worktree.** Another session builds Part A (step 20) in the main folder at the same time. Sharing one folder would mix half-finished files into each other's test and build runs, and mix commits. So Part B lives in `~\Projects\.quest-worktrees\agent-space-part-b` on branch `part-b-pm-map`, and Vikash merges it.
- **2026-11-24 · PM chat = one `claude -p --resume` per message (step 21.1 spike).** Both modes worked on Windows. A long-lived `--input-format stream-json` process would die on every Next.js restart or hot reload and need idle timers and cleanup. One process per message costs about 1 s more startup, and the 1-hour prompt cache keeps the resumed context cheap. Replies still stream (`--include-partial-messages`).
- **2026-11-24 · Map rules (step 21.2).**
  - Every item needs a why.
  - Approval is refused while a quest serves no flow or a flow has no acceptance check, so nothing on the map lacks a reason.
  - An item on the board (`quest_id` set) can't be edited from the map. Its quest has its own plan and seal, so the PM proposes a new quest instead.
  - The PM removes only drafts. Vikash can remove anything on the map page, and the quest itself stays.
  - "Done" is derived when read: a quest is done when its quest is merged, a flow when all its quests are. Only check results are stored, so the status can't drift from the board.
  - Dependencies set the priority: depth 0 → 1, depth 1 → 2, … max 5.
  - The spec listed three tables. `pm_messages` (the chat the page shows) and `pm_checks` (the check queue) were added because the UI and the runner need them.
- **2026-11-24 · PM chat (step 21.4).**
  - The Next server runs the turn itself (`src/pm/chat.ts`, from `POST /api/pm`), not the runner, because chat is interactive. The reply streams back as NDJSON (one JSON event per line).
  - One reply at a time per project, using an in-memory lock.
  - Each turn is checked before it starts: allowlisted repo, a message of 1-8000 characters, and the daily budget (the board's "Resume now" override counts).
  - The PM run is isolated the same way as the brain (`--setting-sources project,local`, `--strict-mcp-config`). Its cwd is the project folder. It gets read tools plus the drafting map tools, and Edit/Write/Bash/Agent are denied outright.
  - Sonnet at `--effort medium` (`QUEST_PM_MODEL`), `--max-budget-usd` $0.30 per reply (`QUEST_BUDGET_PM_TURN`), 25 turns, 5 min.
  - Board events (map approved, brain flags, check results) go into the PM's next prompt as "board updates", so the PM hears about them without a separate run.
  - If `--resume` fails (session gone), the turn retries once with a fresh session and a recap of the last 12 messages, instead of failing.
  - Vikash's own words are instructions, not fenced. File contents stay data (`prompts/pm.md`).
- **2026-11-24 · Map view is read-only (step 21.5).** No dragging or wiring boxes on the page. The PM drafts the map in the chat and Vikash approves it, so there's one way to change the map and it's always explained in words. React Flow draws it; dagre lays it out top-down: flows, then the quests serving them (a dependent below what it waits for), then decisions. A List view shows the same as an indented tree, and is the keyboard-friendly way in. The chosen view is remembered per browser (localStorage, wrapped in try/catch). Approving goes through a dialog that states the counts and lists anything blocking it.
- **2026-11-24 · Brain as scrum master (step 21.6).**
  - The "next quest" suggestion is computed by code, not by a brain run. It's the quest that's on the Notice Board with everything it depends on merged, then by priority. It's deterministic and free, where asking the brain would cost a run each time the board looks.
  - It's shown on the board and the map. It never moves a quest: Vikash still sends it to the War Room.
  - The brain reads the map (`map_get`) and flags it (`map_flag`, logged as "Map flag: …" on the quest and posted in the PM chat). It has no tool that changes the map.
  - Flags reuse the `result` event type with a prefix, so the events table's `CHECK` constraint needs no table rebuild.
- **2026-11-24 · PM checks run in the runner (step 21.7).**
  - A check is background work like a quest, so it gets the same treatment: a free slot, one run per repo, the daily budget, and the usage-limit pause.
  - Quests go first; a check starts only when no quest is waiting. Auto-checks are queued each tick (free), once per flow per time it becomes done (a newer check row means "handled").
  - The check runs on a temporary **detached checkout of main** (`pm-check-<id>` under the worktree root). It's never Vikash's copy, and it's removed afterwards.
  - The PM gets read tools, the quest runs' safe test commands, and `map_check_result` / `map_propose_fix`. For a web app (any of its quests needed a browser), the dev server starts and the PM gets the same localhost-only Playwright as the e2e-runner.
  - `QUEST_BUDGET_PM_CHECK` (default $0.75) caps the run. The cost goes on the `pm_checks` row and counts toward the day.
  - Every flow ends with a verdict: one the PM didn't record becomes "?" with the reason. ✘ only ever produces a **draft** fix quest.
- **2026-11-24 · Docs export is code, on a quest branch (step 21.8).**
  - The map is already structured data, so code writes the readable version: it's exact, free, and can't drift from the database.
  - It writes only a marked block in each of `docs/usecase.md`, `plan.md` and `architecture.md`, so the rest of each file (Learnings, his own notes) is never touched. Line endings are kept.
  - It goes on a quest branch through `ensureWorktree` (without `npm ci`). The quest jumps to "Trial complete, awaiting your merge" in one transaction, so the runner never sees it in the War Room. Vikash reviews the Changes tab and uses the normal Merge button.
  - One open export quest per project is reused (`pm_sessions.export_quest_id`). Nothing happens when the docs wouldn't change.
  - Mermaid is written as text (GitHub renders it), so no `mermaid` package.
- **2026-11-24 · Discuss it first.** Founding with "Discuss it with the PM first" still makes the folder and needs the seal (the PM reads the repo, so rule 6 applies). Sealing then posts no "write the docs" quest; his answers open the PM chat, and the approved map posts the quests.
- **2026-11-24 · PM costs count toward the daily budget.** `spentSince` adds `pm_messages` and `pm_checks` costs to quest costs. They aren't quests, so the per-quest stats and `check-stats.ts` are unchanged.
