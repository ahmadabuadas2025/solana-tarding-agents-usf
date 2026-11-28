import type { Database as SqlJsDatabase, SqlJsStatic, SqlValue } from 'sql.js';
import { drizzle } from 'drizzle-orm/sql-js';
import * as schema from '../../../server/src/db/schema';

/**
 * Browser replacement for the server's db/client.ts (swapped in at build
 * time). SQLite runs in WebAssembly through sql.js, and the engine saves the
 * whole database to IndexedDB on a timer, so a reload picks up where it left.
 *
 * `sqlite` mimics the small slice of better-sqlite3 the server uses
 * directly: prepare().run/all/get, exec, pragma and transaction.
 */

let SQL: SqlJsStatic | null = null;
let initialBytes: Uint8Array | null = null;
let live: SqlJsDatabase | null = null;

/** Called by the engine before buildApp(). */
export function prepareSqlJs(sql: SqlJsStatic, bytes: Uint8Array | null): void {
  SQL = sql;
  initialBytes = bytes;
}

/** The database as bytes, for saving. */
export function exportDatabase(): Uint8Array | null {
  return live ? live.export() : null;
}

type Params = SqlValue[];

function wrap(db: SqlJsDatabase) {
  return {
    prepare(sql: string) {
      return {
        run: (...params: Params) => {
          db.run(sql, params);
          return { changes: db.getRowsModified() };
        },
        all: (...params: Params) => {
          const stmt = db.prepare(sql);
          try {
            stmt.bind(params);
            const rows: Record<string, SqlValue>[] = [];
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
        },
        get: (...params: Params) => {
          const stmt = db.prepare(sql);
          try {
            stmt.bind(params);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.free();
          }
        },
      };
    },
    exec: (sql: string) => db.exec(sql),
    pragma: (text: string) => db.exec(`PRAGMA ${text}`),
    transaction:
      <T>(fn: () => T) =>
      (): T => {
        db.exec('BEGIN');
        try {
          const out = fn();
          db.exec('COMMIT');
          return out;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      },
    close: () => db.close(),
  };
}

export function resolveDbPath(url: string): string {
  return url;
}

export function createDb() {
  if (!SQL) throw new Error('sql.js is not loaded yet.');
  const sqlite = new SQL.Database(initialBytes ?? undefined);
  initialBytes = null;
  sqlite.exec('PRAGMA foreign_keys = ON');
  live = sqlite;
  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite: wrap(sqlite),
    close: () => {
      if (live === sqlite) live = null;
      sqlite.close();
    },
  };
}

export { schema };
