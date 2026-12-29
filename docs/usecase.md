# Use case

## What it is
Quest Board (project name: Mission Control) is a personal, local multi-agent coding system. Vikash writes a coding task ("quest") in a themed web UI. Claude Code acts as the **brain**: it explores the repo, judges difficulty, writes a plan, and after approval routes the work to the cheapest capable agent (Haiku for simple, Sonnet for medium, itself for hard). Tests and review run before anything counts as done.

## Who it's for
Only Vikash, on his own Windows PC, for his own projects:
- side projects
- learning projects
- small tools

It's also a learning project, so it should be understandable, not just working.

## What "done" looks like
- Create a quest in the UI and watch it move: Notice Board → War Room → Awaiting your seal → Ready → On quest → The Trial → Completed / Fallen.
- Each quest runs in its own git worktree and branch (`quest/<id>`) with a quest log that shows which agent did what.
- Plans and risky actions wait for approval (a wax seal in the UI).
- Crashes, hangs and usage limits are handled visibly, not silently.
- A Guild report shows weekly stats per agent and difficulty.
- A README explains how to start the UI and the runner.

## What it won't do
- No public access: it binds to `127.0.0.1` only.
- No other users or accounts.
- No auto-merge to `main`; merging is always Vikash's decision.
- No company or work repos, only allowlisted personal repos.
- No paid services. It uses the existing Claude plan and free, open-source tools.
