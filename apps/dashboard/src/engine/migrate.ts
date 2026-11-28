/**
 * Browser replacement for the server's db/migrate.ts. The same SQL files,
 * bundled as text at build time instead of read from disk.
 */
const files = import.meta.glob('../../../server/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

interface SqliteLike {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...p: unknown[]): unknown;
    all(...p: unknown[]): Array<Record<string, unknown>>;
  };
  transaction<T>(fn: () => T): () => T;
}

export function migrationsDir(): string {
  return 'bundled';
}

export function applyMigrations(sqlite: SqliteLike): string[] {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(sqlite.prepare('SELECT name FROM _migrations').all().map((r) => String(r.name)));
  const ran: string[] = [];
  for (const path of Object.keys(files).sort()) {
    const name = path.split('/').pop()!;
    if (applied.has(name)) continue;
    sqlite.transaction(() => {
      sqlite.exec(files[path]!);
      sqlite.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(name, Date.now());
    })();
    ran.push(name);
  }
  return ran;
}
