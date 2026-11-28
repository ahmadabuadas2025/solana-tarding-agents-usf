import './polyfills';
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { exportDatabase, prepareSqlJs } from './db-client';
import { EngineServer } from './router';

/**
 * The trading engine, running inside the page.
 *
 * On a static host there is no server, so the console starts the same
 * engine the local server runs (agents, scheduler, risk, paper/live
 * execution) right here in the tab. The server's route files answer the
 * console's requests in-process instead of over HTTP. The database is SQLite
 * in WebAssembly, saved to this browser's IndexedDB.
 *
 * The agents run while this tab is open. Close it and they stop; open it
 * again and they continue from the saved state.
 */

const DB_NAME = 'usf-engine';
const STORE = 'files';
const KEY = 'usf.db';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadBytes(): Promise<Uint8Array | null> {
  const db = await idb();
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result instanceof Uint8Array ? req.result : null);
    req.onerror = () => resolve(null);
  });
}

async function saveBytes(bytes: Uint8Array): Promise<void> {
  const db = await idb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(bytes, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Wipe the saved database. Used by "Reset this browser's data". */
export async function resetEngineData(): Promise<void> {
  const db = await idb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * News feeds do not allow requests from other sites, so those go through
 * the Netlify proxy rules in netlify.toml (/feeds/<host>/...).
 */
const PROXIED_HOSTS = new Set(['solana.com', 'www.coindesk.com', 'cointelegraph.com', 'decrypt.co', 'www.theblock.co']);
function routeFeedsThroughProxy(): void {
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    try {
      const url = new URL(raw);
      if (PROXIED_HOSTS.has(url.hostname)) {
        return original(`/feeds/${url.hostname}${url.pathname}${url.search}`, init);
      }
    } catch {
      // Relative URL: leave it alone.
    }
    return original(input, init);
  };
}

export interface Engine {
  handle(method: string, path: string, body: unknown): Promise<{ status: number; payload: unknown }>;
  save(): Promise<void>;
}

let starting: Promise<Engine> | null = null;

export function startEngine(): Promise<Engine> {
  starting ??= boot();
  return starting;
}

async function boot(): Promise<Engine> {
  routeFeedsThroughProxy();
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  prepareSqlJs(SQL, await loadBytes());

  // Imported only now, after the polyfills and the database are in place.
  const [{ buildApp }, routes] = await Promise.all([
    import('../../../server/src/app'),
    Promise.all([
      import('../../../server/src/http/routes/health'),
      import('../../../server/src/http/routes/portfolio'),
      import('../../../server/src/http/routes/agents'),
      import('../../../server/src/http/routes/tokens'),
      import('../../../server/src/http/routes/trades'),
      import('../../../server/src/http/routes/config'),
      import('../../../server/src/http/routes/control'),
      import('../../../server/src/http/routes/activity'),
      import('../../../server/src/http/routes/wallet'),
      import('../../../server/src/http/routes/keys'),
      import('../../../server/src/http/routes/review'),
    ]),
  ]);

  const app = buildApp({ databaseUrl: 'browser' });
  const server = new EngineServer();
  await server.register(
    async (api) => {
      for (const mod of routes) {
        for (const [name, fn] of Object.entries(mod)) {
          if (name.startsWith('register') && typeof fn === 'function') {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await (fn as any)(api, app);
          }
        }
      }
    },
    { prefix: '/api' },
  );

  let dirty = false;
  const save = async () => {
    const bytes = exportDatabase();
    if (bytes) await saveBytes(bytes);
    dirty = false;
  };
  setInterval(() => void save(), 20_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void save();
  });
  window.addEventListener('pagehide', () => void save());

  return {
    async handle(method, path, body) {
      const result = await server.handle(method, `/api${path}`, body);
      if (method !== 'GET') dirty = true;
      if (dirty) void save();
      return result;
    },
    save,
  };
}
