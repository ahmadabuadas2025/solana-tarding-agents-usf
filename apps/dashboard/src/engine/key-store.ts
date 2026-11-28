import { eq } from 'drizzle-orm';
import { secrets } from '../../../server/src/db/schema';

/**
 * Browser replacement for the server's wallet/key-store.ts.
 *
 * In the browser the keys never leave the person's own machine: they sit in
 * the database that is saved to this browser's IndexedDB, and are only ever
 * sent to the providers they belong to. There is no separate key file to
 * encrypt against, so they are stored as given; anyone with access to this
 * browser profile can read them, the same trust boundary as a local .env.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export class SecretStore {
  constructor(private readonly db: AnyDb, _keyPath: string | null = null) {}

  static keyPathFor(): string | null {
    return null;
  }

  get(name: string): string | null {
    const row = this.db.select().from(secrets).where(eq(secrets.name, name)).get();
    return row ? (row.value as string) : null;
  }

  set(name: string, value: string): void {
    this.db
      .insert(secrets)
      .values({ name, value, updatedAt: Date.now() })
      .onConflictDoUpdate({ target: secrets.name, set: { value, updatedAt: Date.now() } })
      .run();
  }

  delete(name: string): void {
    this.db.delete(secrets).where(eq(secrets.name, name)).run();
  }
}
