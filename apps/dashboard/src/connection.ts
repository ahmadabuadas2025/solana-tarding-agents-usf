/// <reference types="vite/client" />
/**
 * Where the console finds its API, and the token it presents.
 *
 * Locally the console is served by the API server itself, so the default is
 * the same-origin `/api` and nothing here is ever needed. On a static host
 * such as Netlify there is no API next to the page: the user types their own
 * server's address (and its API_TOKEN, if set) into the Server connection
 * form. Both stay in this browser's localStorage only. Nothing is built into
 * the bundle, so the deployed site carries no address and no secret.
 */

const URL_KEY = 'usf.apiUrl';
const TOKEN_KEY = 'usf.apiToken';

/** Build-time default, empty unless VITE_API_URL is set for the build. */
const BUILT_IN = (import.meta.env.VITE_API_URL as string | undefined)?.trim() ?? '';

function read(key: string): string {
  try {
    return localStorage.getItem(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

/** Normalise "https://host" or "https://host/" or "https://host/api" to ".../api". */
export function normaliseServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

export function apiBase(): string {
  return normaliseServerUrl(read(URL_KEY) || BUILT_IN) || '/api';
}

export function apiToken(): string {
  return read(TOKEN_KEY);
}

export function savedServerUrl(): string {
  return read(URL_KEY);
}

export function saveConnection(serverUrl: string, token: string): void {
  const url = serverUrl.trim();
  if (url) localStorage.setItem(URL_KEY, url);
  else localStorage.removeItem(URL_KEY);
  if (token.trim()) localStorage.setItem(TOKEN_KEY, token.trim());
  else localStorage.removeItem(TOKEN_KEY);
}

export function clearConnection(): void {
  localStorage.removeItem(URL_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

/** True when the page is being served by the API server (the local setup). */
export function isSameOriginDefault(): boolean {
  return apiBase() === '/api';
}

/**
 * True when the trading engine should run inside this page: the console is
 * on a static host (anything but the local server) and no remote server has
 * been configured. `?engine=browser` forces it, for trying it out locally.
 */
export function runsInBrowser(): boolean {
  if (typeof location === 'undefined') return false;
  if (new URLSearchParams(location.search).get('engine') === 'browser') return true;
  if (!isSameOriginDefault()) return false;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !local;
}
