import { Buffer } from 'buffer';

/**
 * Globals the server code expects from Node. Imported first by the engine,
 * before any server module is evaluated.
 */
const g = globalThis as unknown as Record<string, unknown>;
g.Buffer ??= Buffer;
g.global ??= globalThis;
g.process ??= {
  env: { NODE_ENV: 'production', LOG_LEVEL: 'info', DATABASE_URL: 'browser' },
  argv: [],
  cwd: () => '/',
  exitCode: 0,
  versions: {},
  nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => fn(...args)),
};
