import { redact } from '../../../server/src/config/env';
import { activityLog } from '../../../server/src/observability/activity-log';

/**
 * Browser replacement for the server's observability/logger.ts. The pino
 * calls the server makes (info/warn/error/debug with an optional context
 * object first) go to the browser console and the Activity feed.
 */
type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
const ORDER: Level[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];

function make(bindings: Record<string, unknown> = {}, min: Level = 'info'): Record<string, unknown> {
  const write = (level: Level) => (first?: unknown, second?: unknown) => {
    if (ORDER.indexOf(level) < ORDER.indexOf(min)) return;
    const context = typeof first === 'object' && first !== null ? (first as Record<string, unknown>) : null;
    const message = typeof first === 'string' ? first : typeof second === 'string' ? second : '';
    const safe = context ? redact({ ...bindings, ...context }) : Object.keys(bindings).length ? redact(bindings) : null;
    try {
      if (message) activityLog.recordLog(level, message, safe);
    } catch {
      // The feed must never break logging.
    }
    const fn = level === 'error' || level === 'fatal' ? console.error : level === 'warn' ? console.warn : console.log;
    fn(`[usf] ${message}`, ...(safe ? [safe] : []));
  };
  const logger: Record<string, unknown> = {
    level: min,
    trace: write('trace'),
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    fatal: write('fatal'),
    child: (more: Record<string, unknown>) => make({ ...bindings, ...more }, min),
    flush: () => {},
  };
  return logger;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createLogger(): any {
  return make();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Logger = any;
export { redact };
