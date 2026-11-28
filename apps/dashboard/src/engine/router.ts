import { AppError } from '../../../server/src/core/errors';

/**
 * A tiny stand-in for Fastify, so the server's own route files run unchanged
 * inside the page. It supports exactly what those routes use: get/post/put/
 * patch/delete with :params, a prefix via register(), request.params/query/
 * body/headers/url/method, and reply.status().send().
 */

type Handler = (request: EngineRequest, reply: EngineReply) => unknown;

interface Route {
  method: string;
  parts: string[];
  handler: Handler;
}

export interface EngineRequest {
  method: string;
  url: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
}

class EngineReply {
  statusCode = 200;
  payload: unknown = undefined;
  sent = false;
  status(code: number) { this.statusCode = code; return this; }
  code(code: number) { return this.status(code); }
  header() { return this; }
  type() { return this; }
  send(payload?: unknown) { this.payload = payload; this.sent = true; return this; }
}

export class EngineServer {
  private routes: Route[] = [];
  constructor(private readonly prefix = '') {}

  private add(method: string, path: string, handler: Handler) {
    const full = (this.prefix + path).replace(/\/+/g, '/');
    this.routes.push({ method, parts: full.split('/').filter(Boolean), handler });
  }
  get(path: string, handler: Handler) { this.add('GET', path, handler); }
  post(path: string, handler: Handler) { this.add('POST', path, handler); }
  put(path: string, handler: Handler) { this.add('PUT', path, handler); }
  patch(path: string, handler: Handler) { this.add('PATCH', path, handler); }
  delete(path: string, handler: Handler) { this.add('DELETE', path, handler); }
  addHook() {}

  async register(fn: (server: EngineServer) => unknown, opts: { prefix?: string } = {}) {
    const child = new EngineServer(this.prefix + (opts.prefix ?? ''));
    await fn(child);
    this.routes.push(...child.routes);
  }

  async handle(method: string, url: string, body: unknown): Promise<{ status: number; payload: unknown }> {
    const parsed = new URL(url, 'http://engine');
    const parts = parsed.pathname.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const match = route.parts.every((p, i) => {
        if (p.startsWith(':')) {
          params[p.slice(1)] = decodeURIComponent(parts[i]!);
          return true;
        }
        return p === parts[i];
      });
      if (!match) continue;

      const reply = new EngineReply();
      const request: EngineRequest = {
        method,
        url: parsed.pathname + parsed.search,
        params,
        query: Object.fromEntries(parsed.searchParams),
        body,
        headers: {},
      };
      try {
        const result = await route.handler(request, reply);
        const payload = reply.sent ? reply.payload : result;
        // Round-trip through JSON so the console gets exactly what HTTP would give it.
        return { status: reply.statusCode, payload: payload === undefined ? null : JSON.parse(JSON.stringify(payload)) };
      } catch (err) {
        if (err instanceof AppError) {
          return {
            status: err.statusCode,
            payload: { error: err.code, message: err.message, details: err.details ?? null },
          };
        }
        console.error('[usf] engine request failed', err);
        return { status: 500, payload: { error: 'INTERNAL', message: 'Something went wrong.' } };
      }
    }
    return { status: 404, payload: { error: 'NOT_FOUND', message: 'No such route.' } };
  }
}
