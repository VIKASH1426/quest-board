# Flows

1. **Intake.** Vikash creates a quest in the UI (wizard: title → repo → description → difficulty guess), optionally starting from a template (add tests, explain a folder, upgrade a dependency, security check). It lands on the **Notice Board**. He moves it to the **War Room**.

2. **Planning.**
   - The runner starts the brain in the quest's worktree.
   - The brain explores the code, sets difficulty (Bronze/Silver/Gold), and splits big quests into sub-quests (`parent_id`). Cards link sub-quests to their parent, and the parent shows how many are done.
   - It writes the plan: steps, agent per step, files, and what "done" looks like.
   - It calls `request_approval(kind=plan)`, and the run ends in **Awaiting your seal**.

3. **Plan approval.** Vikash approves, edits or rejects.
   - Approved → **Ready to depart**.
   - Rejected → back to the **War Room**, where the runner re-plans and tells the brain the reason.

4. **Execution.** (For a quest marked **Needs a browser**, the runner first starts the project's dev server on a free local port and stops it when the run ends; the e2e-runner checks the pages with a headless browser that can open only that address.)
   - The runner resumes the session (`--resume <session_id>`), and the quest goes **On quest**.
   - The brain delegates per the routing rules; subagents work and report back.
   - Events stream into the quest log, tagged by agent.

5. **The Trial (quality gate).**
   - `test-runner` runs; failures go back to the implementing agent.
   - Then `reviewer` runs; problems go back.
   - More than 2 loops → **Awaiting your seal** with a summary.
   - All clear → the brain calls `complete_quest(passed)`, and the quest shows Trial complete (still in `trial`, with its report). The runner commits the changes on `quest/<id>`.
   - Tests that already failed on the base branch, outside the quest's scope, don't block "passed"; they're listed in the report.
   - Then the runner double-checks for free: it runs the project's `test`/`typecheck`/`lint` scripts. New failures (not on the base too) send the quest back with just that output (max 2 rounds, then **Awaiting your seal**).
   - Something left for Vikash → `complete_quest(needs_attention)` → **Awaiting your seal**.

6. **Action approval.** A risky action (push, install, migration, delete outside the worktree, non-allowlisted network) triggers `request_approval(kind=action, allowed_tool_rule)`, and the run ends.
   - Approve → resume with that exact rule added to `--allowedTools`.
   - Deny → resume with the reason; the brain adapts or stops.

7. **Review and merge.**
   - Accept: Vikash checks the **Changes** tab and clicks **Merge into main** (refused if his copy has uncommitted changes; undone on a conflict). He can still merge by hand and click Mark merged.
   - Request changes: he writes a comment on the quest page; the quest goes back to Ready and the runner resumes the same session with it, then the Trial runs again. At most 2 per quest.
   - Reject (Abandon, with a confirm): branch and worktree deleted, quest **Fallen**.
   - Merged → **Completed**, worktree removed and the branch deleted with `git branch -d` (kept if git says it isn't merged), small celebration.

8. **Failure and recovery.**
   - Crash → 1 retry with `--resume`, then **Fallen** with the error.
   - No events for N minutes → **Lost in the dungeon** (card flickers).
   - Usage limit hit → pause the queue and show a banner.
   - Daily budget reached (`QUEST_DAILY_BUDGET`) → no new run starts; the banner says why until midnight. **Resume now** overrides it for the rest of the day.
   - Max turns → **Awaiting your seal** with what's done and what's left.
   - Over budget (a run hits its `--max-budget-usd` cap, or less than $0.05 of the quest budget is left) → **Awaiting your seal**, no retry. **Raise budget and continue** adds one base budget and sends it back to the runner.
   - Runner restart → orphaned `on_quest` quests are marked interrupted.

9. **Found a new project.**
   - Vikash clicks **Found a project** on the board, picks a name (lowercase letters, numbers, dashes) and answers: what it does, who it's for, what "done" looks like.
   - Code, not an agent, creates `~\Projects\<name>` (refuses if it exists): `git init` on `main`, a `.gitignore` that always includes `.env`, `README.md`, a `docs/` skeleton with the answers in `usecase.md`, and one commit "Add project docs".
   - The project shows as **awaiting your seal**. Agents can't touch it yet.
   - **Seal** → it joins the allowlist (alongside `.env`), and a first quest "Write the project docs" is posted on the Notice Board with the answers. From there it's a normal quest: the brain plans (including a free stack), Vikash seals the plan, the `scribe` writes the docs on `quest/<id>`, and Vikash merges.
   - No GitHub repo or push (that needs a login: step 10).
   - **Remove** (Projects page): takes it off the allowlist once it has no active quests. Deleting its folder is a separate tick-box plus typing its name.

10. **Guild report (weekly).** Quests done and fallen, average time per difficulty, review loops per agent, misrouted quests, est. cost per class, and where the usage went: cost per difficulty, cost per finished quest, wasted usage (fallen, retried, rejected plans) and cache hit rate.

11. **Scheduled quests.** On `/schedules` Vikash sets a quest to post daily or weekly at a local hour. When due, the runner posts it to the **Notice Board** (once, even after downtime; not again while the last one is untouched). It runs only when he moves it to the War Room.

12. **The Legion room (presence).** `/legion` follows every flow above from the quest log, read-only:
    - **Planning:** a plan run going with no subagent working → the Warden is "studying the orders…"; the quest is "Planning" on the Orders board. The plan seal (nobody has worked yet) shows on the Throne.
    - **Execution:** each hand-out (`delegate`) → the Warden "routes" and that agent rises from the Shadow Pool and marches to the project's battleground; its tool calls → working, with a bubble ("editing main.ts", "running tests", "reading the code"); a denied tool → still working, "blocked: needs approval"; its result → it returns ("done", "all green", "looks good").
    - **The Trial:** test-runner and reviewer rise like any agent; the quest chip says "Testing" while one of them is on it.
    - **Approval:** a quest awaiting a seal with a pending request → its last subagent kneels with a seal; the seal opens the usual seal panel. Sealed → it goes home.
    - **Failure:** a failed subagent, a failed run, a runner error or a fallen quest → active agents flicker red ("fell"), then return; "Lost in the dungeon" only shows in the log strip.
    - **Run ends / runner stops:** anyone still active on a quest that left the running list goes home.
    - **Concurrency 2:** the same agent on two quests shows a faint echo at the second battleground ("Flicker ×2").
    - **Demo mode** replays the same shapes (two orders, Flicker and Bastion, then Sentry and Arbiter, both ending at a seal) without the database or runner.

13. **Talk to the product manager (step 21).**
   - Vikash opens **Talk to the PM** on the Projects page (any allowed repo), or ticks **Discuss it with the PM first** when founding. Sealing that project then posts no quest and opens the chat with his three answers.
   - Each message runs the PM once (`claude -p --resume`, read-only on the project, map tools only). The reply streams onto the page; the PM's actions ("reading usecase.md", "drafting the map") show as it works.
   - The PM asks, pushes back, and drafts flows (with "how we'll know it works" checks), quests (each with a why, serving a flow) and decisions. The map on the page grows as it does.
   - Each reply has its own budget and counts toward today's. After an hour idle, the page warns that the next reply costs more.

14. **Approve the map and deliver it (step 21).**
   - **Approve map** shows what it does ("2 flows, 4 quests, 2 decisions; 4 new quests go to the Notice Board") and refuses while a quest serves no flow or a flow has no check. Confirming posts each quest with its why, its flow's check and its order (priority from dependencies).
   - From there, each quest is a normal quest: Vikash moves it to the War Room, the brain plans it (citing the flow), he seals the plan, and the Trial runs as usual. The board and the map show **Next by the map**: the quest whose dependencies are merged.
   - If the brain finds the map wrong or impossible, it calls `map_flag`. The flag shows on the quest, in the PM chat and on the map; the PM and Vikash decide what changes.
   - When all of a flow's quests are merged (and auto-check is on), the runner queues a **PM check**; **Check now** does the same by hand. The PM walks the flow's acceptance check on a fresh checkout of main (in a browser for a web app) and records ✔ works, ✘ broken, or ? couldn't check, on the map and in the chat. A broken flow gets a proposed fix quest as a draft, which Vikash approves like any map change.
