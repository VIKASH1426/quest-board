# Quest Board

[![tests](https://github.com/VIKASH1426/quest-board/actions/workflows/tests.yml/badge.svg)](https://github.com/VIKASH1426/quest-board/actions/workflows/tests.yml)

A local multi-agent coding system. You post a task, approve the plan, and it goes to the cheapest agent that can do the job.

![The Legion room replaying its scripted demo](docs/images/legion-demo.png)

## How a task moves

1. You post a **quest** on the board.
2. The **brain** (Claude Code) reads the code, judges the difficulty and writes a plan.
3. You approve or reject the plan.
4. The work is routed: simple to Haiku, medium to Sonnet, hard to the brain itself.
5. Tests and a separate review run, with at most two repair loops.
6. You read the diff and merge. Nothing merges without you.

## Engineering highlights

- **Isolation:** one Git worktree and branch per quest.
- **Least privilege:** each run gets an explicit tool list. Risky commands pause, and approval allows only that exact command.
- **Budgets:** limits per quest and per day; the queue pauses when the day's budget is used.
- **Recovery:** interrupted quests resume, and crashes are retried once and then reported.
- **Custom MCP server:** agents can change the board only through validated tools.

```mermaid
flowchart TB
    UI[Next.js board] <--> DB[(SQLite)]
    R[Runner] <--> DB
    R -->|one worktree per quest| B[Brain: Claude Code]
    B --> S[Haiku or Sonnet subagents]
    B <-->|validated tools| M[Task-board MCP server]
    M <--> DB
```

## Run it

Needs Windows, Node.js 22, Git and a signed-in Claude Code CLI.

```
npm install
npm run dev       # UI on http://127.0.0.1:4322
npm run runner    # in a second terminal
```

Create `.env` with `QUEST_REPO_ALLOWLIST=C:\path\to\a\repo` (separate several with `;`). Agents can work only in listed repositories. To look around without using Claude, open `/legion` and press **Demo**.

More: [user guide](docs/guide.md), [architecture and decisions](docs/architecture.md), [flows](docs/flows.md).

## Tests

`npm test` (250 tests) and `npm run typecheck`.

One test opens a real browser. Install it once with `node node_modules/playwright/cli.js install chromium`.

## Limits

- Built for one person on Windows. It has no accounts and binds to `127.0.0.1`.
- Costs shown are estimates.
- Some docs mention Guild Hall, a separate private project.

Several agents and skills are adapted from [ECC](https://github.com/affaan-m/ECC) (MIT); the originals and licence are in `vendor/ecc`.

Built with AI coding agents. I set the requirements, made the design decisions and approved the results.

## Licence

[MIT](LICENSE). Material from ECC keeps its own MIT licence, in `vendor/ecc`.
