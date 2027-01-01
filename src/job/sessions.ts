import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { need } from "../lib/errors.ts";
import { now } from "../lib/time.ts";
import { IN_SBX_VARIABLE } from "./sbx.ts";
import { STATE } from "./state.ts";

export const DB_PATH = join(STATE, "alphonse.db");
const BUSY_WAIT_MS = 5000;

/** Columns added to `usage` after its first release. All may be empty; see `Usage` in usage.ts. */
const ADDED_USAGE_COLUMNS = {
  harness: "TEXT",
  source: "TEXT",
  cache_write: "INTEGER",
  requests: "INTEGER",
  first_context: "INTEGER",
  peak_context: "INTEGER",
  compactions: "INTEGER",
  sub_compactions: "INTEGER",
  sub_cost: "REAL",
  duration_ms: "INTEGER",
  exit: "INTEGER",
  outcome: "TEXT",
};

export type Session = { id: number; started: string; runs: number };

let opened: Database | null = null;

function missingUsageColumns(handle: Database): [string, string][] {
  const rows = handle
    .query<{ name: string }, []>("SELECT name FROM pragma_table_info('usage')")
    .all();
  const present = new Set(rows.map((row) => row.name));
  return Object.entries(ADDED_USAGE_COLUMNS).filter(([name]) => !present.has(name));
}

/*
 * The board and the loop can open an old database at the same moment. The write lock makes one wait
 * for the other, and the second look inside it sees the columns the first one added.
 */
function widenUsage(handle: Database): void {
  if (!missingUsageColumns(handle).length) {
    return;
  }
  const addMissing = handle.transaction(() => {
    for (const [name, type] of missingUsageColumns(handle)) {
      handle.run(`ALTER TABLE usage ADD COLUMN ${name} ${type}`);
    }
  });
  addMissing.immediate();
}

export function db(): Database {
  if (opened) {
    return opened;
  }
  need(!process.env[IN_SBX_VARIABLE], "the run history is not available inside the sandbox");
  mkdirSync(STATE, { recursive: true });
  const handle = new Database(DB_PATH, { create: true, strict: true });
  handle.run(`PRAGMA busy_timeout = ${BUSY_WAIT_MS}`);
  handle.run("PRAGMA journal_mode = WAL");
  handle.run(
    "CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, started TEXT NOT NULL)",
  );
  handle.run(
    `CREATE TABLE IF NOT EXISTS runs (
       id TEXT PRIMARY KEY,
       session INTEGER NOT NULL REFERENCES sessions(id),
       job TEXT NOT NULL DEFAULT ''
     )`,
  );
  handle.run("CREATE INDEX IF NOT EXISTS runs_session ON runs(session)");
  handle.run(
    `CREATE TABLE IF NOT EXISTS usage (
       run TEXT PRIMARY KEY,
       job TEXT NOT NULL,
       stage TEXT NOT NULL,
       model TEXT NOT NULL,
       input INTEGER NOT NULL,
       cached INTEGER NOT NULL,
       output INTEGER NOT NULL,
       credits REAL,
       cost REAL
     )`,
  );
  handle.run("CREATE INDEX IF NOT EXISTS usage_job ON usage(job)");
  widenUsage(handle);
  opened = handle;
  return handle;
}

export function startSession(): number {
  const row = db()
    .query<{ id: number }, { started: string }>(
      "INSERT INTO sessions (started) VALUES ($started) RETURNING id",
    )
    .get({ started: now() });
  return row?.id ?? 0;
}

export function currentSession(): number {
  const row = db().query<{ id: number | null }, []>("SELECT max(id) AS id FROM sessions").get();
  return row?.id ?? startSession();
}

export function currentSessionStart(): string {
  currentSession();
  const row = db()
    .query<{ started: string }, []>("SELECT started FROM sessions ORDER BY id DESC LIMIT 1")
    .get();
  return row?.started ?? now();
}

export function recordRun(id: string, job: string): void {
  db()
    .query("INSERT OR IGNORE INTO runs (id, session, job) VALUES ($id, $session, $job)")
    .run({ id, session: currentSession(), job });
}

export function sessionRunIds(session: number): Set<string> {
  const rows = db()
    .query<{ id: string }, { session: number }>("SELECT id FROM runs WHERE session = $session")
    .all({ session });
  return new Set(rows.map((row) => row.id));
}

export function forgetRuns(ids: string[]): void {
  const forget = db().query("DELETE FROM runs WHERE id = $id");
  db().transaction(() => {
    for (const id of ids) {
      forget.run({ id });
    }
  })();
}

export function listSessions(): Session[] {
  return db()
    .query<Session, []>(
      `SELECT sessions.id, sessions.started, count(runs.id) AS runs
         FROM sessions LEFT JOIN runs ON runs.session = sessions.id
        GROUP BY sessions.id ORDER BY sessions.id DESC`,
    )
    .all();
}

export function dropEmptySessions(): void {
  db()
    .query(
      `DELETE FROM sessions
        WHERE id < (SELECT max(id) FROM sessions)
          AND id NOT IN (SELECT DISTINCT session FROM runs)`,
    )
    .run();
}
