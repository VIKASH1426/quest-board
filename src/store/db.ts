// Opens the SQLite database and creates/upgrades the schema.
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { APPROVAL_KINDS, APPROVAL_STATUSES, DIFFICULTIES, EVENT_TYPES, PROJECT_STATUSES, STATUSES } from "./types";
import { MAP_KINDS, MAP_LINK_KINDS, MAP_STATUSES, PM_ROLES } from "./map-types";

const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

// Schema version 1. To change the schema later, add a version 2 block in migrate(); never edit this one.
const SCHEMA_V1 = `
CREATE TABLE quests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT    NOT NULL,
  description    TEXT    NOT NULL DEFAULT '',
  repo_path      TEXT    NOT NULL,
  priority       INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  status         TEXT    NOT NULL DEFAULT 'notice_board' CHECK (status IN (${list(STATUSES)})),
  difficulty     TEXT    CHECK (difficulty IN (${list(DIFFICULTIES)})),
  plan           TEXT,
  assigned_agent TEXT,
  parent_id      INTEGER REFERENCES quests(id) ON DELETE SET NULL,
  session_id     TEXT,
  worktree_path  TEXT,
  branch         TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  review_loops   INTEGER NOT NULL DEFAULT 0,
  report         TEXT,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);
CREATE INDEX quests_status ON quests(status);

CREATE TABLE events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  quest_id     INTEGER NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
  ts           TEXT    NOT NULL,
  agent        TEXT    NOT NULL,
  type         TEXT    NOT NULL CHECK (type IN (${list(EVENT_TYPES)})),
  summary      TEXT    NOT NULL,
  cost_usd_est REAL,
  duration_ms  INTEGER
);
CREATE INDEX events_quest ON events(quest_id, id);

CREATE TABLE approvals (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  quest_id          INTEGER NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
  kind              TEXT    NOT NULL CHECK (kind IN (${list(APPROVAL_KINDS)})),
  details           TEXT    NOT NULL,
  allowed_tool_rule TEXT,
  status            TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN (${list(APPROVAL_STATUSES)})),
  reason            TEXT,
  created_at        TEXT    NOT NULL,
  decided_at        TEXT
);
CREATE INDEX approvals_quest ON approvals(quest_id, status);
`;

// Version 2: projects founded from the Quest Board (a second allowlist source, once sealed).
const SCHEMA_V2 = `
CREATE TABLE projects (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL UNIQUE,
  path           TEXT    NOT NULL UNIQUE,
  what           TEXT    NOT NULL,
  who            TEXT    NOT NULL,
  done           TEXT    NOT NULL,
  commit_sha     TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'awaiting_seal' CHECK (status IN (${list(PROJECT_STATUSES)})),
  first_quest_id INTEGER REFERENCES quests(id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL,
  sealed_at      TEXT
);
`;

// Version 3: money Vikash added to a quest's budget with "Raise budget" (step 13.1).
const SCHEMA_V3 = `
ALTER TABLE quests ADD COLUMN budget_extra_usd REAL NOT NULL DEFAULT 0;
`;

// Version 4: tokens per run and model (step 13.3), on the same quest-log lines that carry est. cost.
const SCHEMA_V4 = `
ALTER TABLE events ADD COLUMN tokens_in INTEGER;
ALTER TABLE events ADD COLUMN tokens_out INTEGER;
ALTER TABLE events ADD COLUMN tokens_cache_read INTEGER;
ALTER TABLE events ADD COLUMN tokens_cache_write INTEGER;
`;

// Version 5: scheduled quests (step 17.2). They post to the Notice Board; Vikash decides when they run.
const SCHEMA_V5 = `
CREATE TABLE schedules (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT    NOT NULL,
  description    TEXT    NOT NULL DEFAULT '',
  repo_path      TEXT    NOT NULL,
  difficulty     TEXT    CHECK (difficulty IN (${list(DIFFICULTIES)})),
  every          TEXT    NOT NULL CHECK (every IN ('daily', 'weekly')),
  weekday        INTEGER CHECK (weekday BETWEEN 0 AND 6),
  hour           INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  enabled        INTEGER NOT NULL DEFAULT 1,
  last_run_at    TEXT,
  last_quest_id  INTEGER REFERENCES quests(id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL
);
`;

// Version 6: "Needs a browser" on a quest (step 15.3): the runner starts the dev server and gives the e2e-runner Playwright.
const SCHEMA_V6 = `
ALTER TABLE quests ADD COLUMN needs_browser INTEGER NOT NULL DEFAULT 0;
`;

// Version 7: the product manager and the project map (step 21). `project` = the repo path as the allowlist spells it.
const SCHEMA_V7 = `
CREATE TABLE map_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project     TEXT    NOT NULL,
  kind        TEXT    NOT NULL CHECK (kind IN (${list(MAP_KINDS)})),
  title       TEXT    NOT NULL,
  why         TEXT    NOT NULL,
  details     TEXT    NOT NULL DEFAULT '',
  acceptance  TEXT,
  status      TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN (${list(MAP_STATUSES)})),
  quest_id    INTEGER REFERENCES quests(id) ON DELETE SET NULL,
  check_note  TEXT,
  checked_at  TEXT,
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
CREATE INDEX map_items_project ON map_items(project);

CREATE TABLE map_links (
  from_id    INTEGER NOT NULL REFERENCES map_items(id) ON DELETE CASCADE,
  to_id      INTEGER NOT NULL REFERENCES map_items(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN (${list(MAP_LINK_KINDS)})),
  status     TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  created_at TEXT    NOT NULL,
  PRIMARY KEY (from_id, to_id, kind)
);

CREATE TABLE pm_sessions (
  project         TEXT    PRIMARY KEY,
  session_id      TEXT,
  last_activity   TEXT,
  auto_check      INTEGER NOT NULL DEFAULT 1,
  export_quest_id INTEGER REFERENCES quests(id) ON DELETE SET NULL
);

CREATE TABLE pm_messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project      TEXT    NOT NULL,
  role         TEXT    NOT NULL CHECK (role IN (${list(PM_ROLES)})),
  text         TEXT    NOT NULL,
  cost_usd_est REAL,
  created_at   TEXT    NOT NULL
);
CREATE INDEX pm_messages_project ON pm_messages(project, id);

CREATE TABLE pm_checks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project      TEXT    NOT NULL,
  flow_id      INTEGER REFERENCES map_items(id) ON DELETE CASCADE,
  trigger      TEXT    NOT NULL CHECK (trigger IN ('auto', 'manual')),
  status       TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  summary      TEXT,
  cost_usd_est REAL,
  created_at   TEXT    NOT NULL,
  finished_at  TEXT
);

ALTER TABLE projects ADD COLUMN discuss_first INTEGER NOT NULL DEFAULT 0;
`;

function migrate(db: Database.Database) {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version < 1) {
    db.transaction(() => {
      db.exec(SCHEMA_V1);
      db.pragma("user_version = 1");
    })();
  }
  if (version < 2) {
    db.transaction(() => {
      db.exec(SCHEMA_V2);
      db.pragma("user_version = 2");
    })();
  }
  if (version < 3) {
    db.transaction(() => {
      db.exec(SCHEMA_V3);
      db.pragma("user_version = 3");
    })();
  }
  if (version < 4) {
    db.transaction(() => {
      db.exec(SCHEMA_V4);
      db.pragma("user_version = 4");
    })();
  }
  if (version < 5) {
    db.transaction(() => {
      db.exec(SCHEMA_V5);
      db.pragma("user_version = 5");
    })();
  }
  if (version < 6) {
    db.transaction(() => {
      db.exec(SCHEMA_V6);
      db.pragma("user_version = 6");
    })();
  }
  if (version < 7) {
    db.transaction(() => {
      db.exec(SCHEMA_V7);
      db.pragma("user_version = 7");
    })();
  }
}

/** Open (and create if needed) the database. Use ":memory:" in tests. */
export function openDb(file: string): Database.Database {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  // WAL lets the UI read while the runner/MCP server write, without "database is locked" errors.
  if (file !== ":memory:") db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000"); // wait up to 5s for another writer instead of failing
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
