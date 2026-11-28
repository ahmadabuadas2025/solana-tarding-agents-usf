import pkg from '../../../server/package.json';

/** Browser replacement for the server's core/version.ts. */
export const APP_VERSION: string = (pkg as { version?: string }).version ?? 'unknown';
export const STARTED_AT = Date.now();
