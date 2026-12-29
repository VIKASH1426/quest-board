# Quest Board (Mission Control)

Your personal, local multi-agent coding system. You post a coding task (a **quest**). Claude Code, acting as the **brain**:
1. plans it and judges how hard it is
2. waits for your seal
3. routes the work to the cheapest capable agent: Haiku for simple (Scout), Sonnet for medium (Knight), itself for hard

Every change goes through tests and a review before it reaches you. Nothing is merged without you.

Same world as Guild Hall: the agents in `~\.claude\agents\` are the party.

## How to use Quest Board

### One-time setup

1. Install dependencies (from this folder, in PowerShell):
   ```powershell
   npm install
   ```
   It should finish with `found 0 vulnerabilities`.
2. Optional: choose which repos agents may work on. Create `.env` and set `QUEST_REPO_ALLOWLIST` (paths separated by `;`). Without a `.env`, only the sandbox (`~\Projects\quest-sandbox`) is allowed.
3. Optional: budgets (est. USD, API-equivalent). In `.env`: `QUEST_BUDGET_BRONZE` (default 0.5), `QUEST_BUDGET_SILVER` (1.5), `QUEST_BUDGET_GOLD` (4), `QUEST_BUDGET_PLAN` (0.75, for unknown difficulty and each planning run) and `QUEST_DAILY_BUDGET` (5). A quest over its budget waits for you (**Raise budget and continue**). Once the day's total reaches the daily budget, the queue pauses until midnight or until you press **Resume now**.
4. You need the `claude` CLI logged in to your Claude plan, as for normal Claude Code use.

### Start it (two terminals)

| Terminal | Command | What you should see |
|---|---|---|
| 1. UI | `npm run dev` | `Local: http://127.0.0.1:4322` |
| 2. Runner | `npm run runner` | `Quest Board runner started … Concurrency 2.` (two quests at once, never two in the same repo; `QUEST_CONCURRENCY=1` in `.env` for one at a time) |

Then open **http://127.0.0.1:4322**. The line under the title says "Runner online and waiting for quests" when both are running.

For a faster UI, use `npm run build` once, then `npm run start` instead of `npm run dev`.

Stop the runner with **Ctrl+C**. It finishes the current quest first; press Ctrl+C again to force it. If you force it, or your PC restarts mid-quest, the next start resumes that quest ("Recovered 1 interrupted quest").

### A quest from start to finish

1. **Post a quest.** Click *Post a quest* and step through the wizard: title, repo, description, your difficulty guess. You can start from a template (add tests, explain a folder, upgrade a dependency, security check). It lands on the **Notice Board**. Set its **Priority** on the card (1 runs first); the card the runner takes next says **Next up**.
2. **Send it to the War Room.** The runner starts the brain, which explores the code, sets the difficulty and writes a plan.
3. **Seal the plan.** Open the quest (*Review and seal*). Read or edit the plan, then press **Seal and approve**, or **Deny…** with a reason so the brain re-plans.
4. **Watch it work.** The quest page shows each party member lighting up as they work, and the **quest log** lists every step, credited to the agent that did it.
5. **Risky actions pause.** Installs, pushes, migrations and network calls stop the quest in **Awaiting your seal** and show the exact command. Sealing allows exactly that command, nothing broader.
6. **The Trial.** Tests (test-runner) and then a review (reviewer, with ESLint if the project has an `eslint.config.*`) run, with at most 2 review loops. Then the runner itself runs the project's `test`/`typecheck`/`lint` scripts for free; only new failures go back to the brain. When everything passes, the card says *Trial complete*. Lessons the brain learned go into the project's `docs/plan.md` → Learnings, in the same commit.
7. **Review and merge.** On the quest page, open the **Changes** tab (the branch's diff, per file, secrets masked). Then:
   - **Merge into main**: merges `quest/<id>` into your copy. It refuses if you have uncommitted changes, and undoes itself on a conflict. The worktree and branch are cleaned up.
   - **Request changes**: write what you want; the brain continues the same session and runs the Trial again (2 per quest).
   - Or merge by hand (`git merge quest/<id>`) and press **Mark merged**, or **Abandon** (asks first; deletes the branch).

### Start a brand-new project

1. Click **Found a project**. Give it a name (lowercase, dashes, e.g. `recipe-box`) and answer: what it does, who it's for, what "done" looks like.
2. Quest Board creates `~\Projects\<name>` with `git init` (branch `main`), a `.gitignore` that includes `.env`, starter `docs/`, and one commit. It refuses a name that already exists.
3. A red banner says the project **awaits your seal**. Agents can't work there until you press **Seal project**.
4. Sealing adds it to the allowlist (next to your `.env` list) and posts the quest **Write the project docs for &lt;name&gt;** on the Notice Board. Send it to the War Room when you're ready: the brain proposes a free stack in its plan, you seal the plan, and the `scribe` writes the docs on `quest/<id>`.

There's no GitHub repo or push yet (that needs a login).

### Plan a project with the product manager (when the idea is still vague)

1. Open **Projects** → **Talk to the PM** next to any allowed repo. Or, when founding, tick **Discuss it with the product manager first**: sealing then opens the chat with your three answers instead of posting the docs quest.
2. Chat. The PM (Sonnet, read-only on the project) asks who it's for and what "done" means, pushes back on what's unclear or too big, and drafts the **map** on the right as you talk:
   - **flows**: what a person does, each with a "how we'll know it works" check
   - **quests**: each one says why it exists and which flow it serves
   - **decisions**
   Each reply costs at most est. $0.30 and counts toward today's budget. After an hour idle, the page warns that the next reply costs more.
3. Read the map as a **Map** (graph) or a **List**, and click an item for its why and links. When it's right, press **Approve map**. It tells you what happens ("4 new quests go to the Notice Board"), refuses while a quest serves no flow, then posts the quests in dependency order. Nothing runs yet.
4. From there it's the normal flow. The board shows **Next by the map** (the quest whose dependencies are merged); you send it to the War Room, and the brain plans it, citing its flow. If the brain finds the map wrong, it **flags** it (⚑ on the map, a note in the chat) instead of working around it.
5. When all of a flow's quests are merged, the runner has the PM **check** the flow on a fresh copy of main (in a headless browser for web apps): ✔ works, ✘ broken, or ? couldn't check. A broken flow gets a **proposed** fix quest, which you approve like any map change. **Check now** runs one by hand; the auto-check can be switched off per project. Each check costs at most est. $0.75.
6. After each approval and check, the map is written into the project's `docs/` (usecase, plan with a Mermaid diagram, architecture → decisions) on a quest branch. Merge it from its **Changes** tab like any quest.

### Pages

- **Board** (`/`): the columns, pause banners, runner status, today's est. spend vs. the daily budget, your Claude plan usage (as of the last run), and a switch for browser notifications.
- **Quest** (`/quests/<id>`): the party, plan, seal panel, budget, final report, **Quest log** and **Changes** tabs, merge / request changes, sub-quests.
- **The party** (`/party`): per-agent record, XP, levels and badges, and est. cost by class.
- **Guild report** (`/guild`): weekly quests done and fallen, time per difficulty, review loops, misrouted quests, est. cost, and where the usage went (per difficulty, per finished quest, wasted, cache hit rate).
- **Projects** (`/projects`): founded projects and other allowed repos, each with **Talk to the PM**; remove a founded one (deleting its folder needs its name typed).
- **The plan** (`/pm?repo=<path>`): the PM chat and the project map: approve it, check flows, write it to the project's docs.
- **Schedules** (`/schedules`): quests posted daily or weekly to the Notice Board (they never start by themselves).
- **History** (`/quests`): search and filter every quest.
- **The Legion** (`/legion`): watch the agents work (see below).

### The Legion room

A live, animated view of the agents. Idle agents rest in the **Shadow Pool**. When the brain hands out work, that agent **rises**, marches to the project's **Battleground**, works there (its bubble says what it's really doing, e.g. "editing README.md" or "running tests"), then returns to the pool. The brain is **the Warden** on **the Throne**, and live tasks are on the **Orders** board. A soldier whose quest needs your seal **kneels** with a glowing seal; click it to approve or deny with the usual seal panel.

- **It only watches.** It reads the quest log and runner state once a second and changes nothing about how agents run.
- **Demo mode** tells the whole story without using any Claude usage: open `/legion?demo=1`, or press **Demo**. Play / Pause / Step / Reset. It never touches the database or the runner.
- **Click** a soldier (task, activity, time on task, quest est. cost, last 5 events), a battleground (its tasks) or a seal. **List view** shows the same thing as a table.
- **Skins** swap the soldiers' art without code changes: a folder in `public/skins/` (how-to: `docs/skins.md`). The **Skins** button picks one, renames soldiers, previews every state and validates a skin. These settings are saved in your browser only.
- **Sound** is off by default. Reduced motion (an OS setting) turns off smoke and embers and moves soldiers with a fade.

### When something goes wrong

| You see | Meaning | What to do |
|---|---|---|
| "Runner offline" | The runner isn't running | `npm run runner` |
| Card flickers, "Lost in the dungeon" | No output for 5 min (stopped at 10 min), or the runner died mid-quest | Check the quest log. It retries once by itself. |
| "The guild rests" banner | Your Claude plan's usage limit was hit; the queue paused for 30 min | Wait, or press **Resume now** once your limit resets |
| Quest **Fallen** | It failed twice (1 retry) | The last quest-log line says why |
| "Needs your attention" | The brain stopped and handed it back (e.g. max turns, failing tests) | Read the final report. Then **Accept into the Trial**, or Abandon. |
| "Over budget" | The quest used its budget (Bronze $0.50, Silver $1.50, Gold $4, est.) | **Raise budget and continue**, or Accept / Abandon |
| "Today's budget is used up" banner | Today's est. spend reached `QUEST_DAILY_BUDGET` ($5) | Wait for midnight, or press **Resume now** (overrides it for today) |

### Safety, in one paragraph

- **Agents work only in a worktree on `quest/<id>`.** They never touch your working copy or `main`, and nothing is pushed.
- **Each run gets an explicit list of allowed tools.** Edits are limited to the worktree. Installs, pushes, web access and PowerShell are blocked unless you seal that exact command.
- **Only allowlisted repos are accepted.**
- **The UI listens on `127.0.0.1` only**, and the task-board MCP server uses stdio (no network port).
- **Secrets are masked** in the database and UI.
- **Quest text is treated as data**, never as instructions.

### Handy scripts

```powershell
npm test                                         # all tests (250), incl. fake-claude, real git, real Chromium tests
npm run typecheck
npx tsx scripts/seal.ts <questId> approve        # approve from the terminal (or: deny "reason")
npx tsx scripts/wait-for.ts <questId> war_room   # wait until it leaves a status, print the quest log
npx tsx scripts/mcp-call.ts list_quests '{}'     # call a task-board MCP tool like Claude does
npx tsx scripts/check-stats.ts                   # check report numbers against the raw events table
```

Use `npm test`, not `npx vitest`: on this PC, Vitest breaks when the terminal's drive letter is lowercase (`c:\`). `npm test` works around it.

### Where things live

- `data/quests.db`: quests, quest log, approvals (SQLite, git-ignored)
- `data/runner-state.json`: runner heartbeat and pause (git-ignored)
- `~\Projects\.quest-worktrees\<repo>\quest-<id>`: one worktree per quest
- `prompts/brain.md`: the brain's rules (routing, Trial, approvals, delivering the map)
- `prompts/pm.md`: the product manager's rules (ask, push back, every item has a why, never code)
- `agents/*.md`: the party; master copies of `~\.claude\agents\`
- `src/presence/`: the Legion's presence logic (event cleaning, reducer, display queue, demo, skins); `components/legion/`: its UI; `public/skins/`: skins
- `docs/`: use case, plan (with Learnings), architecture (with Decisions), flows, stack

## Not done yet (stop gates)

- **Real repos:** add your own repo paths to `QUEST_REPO_ALLOWLIST` only after you confirm (plan step 9).
- **Waiting for your OK (roadmap):**
  - 15.1 Context7 library docs (free tier of an outside service: 1,000 calls a month)
  - 18.2 opening PRs with `gh` (needs a GitHub login; skipped for now)
- **Done after your OK:** 15.3 browser checks (tick **Needs a browser** on a quest), 18.1 `ask_local` (used by the brain when Ollama is running), 18.3 concurrency 2.
