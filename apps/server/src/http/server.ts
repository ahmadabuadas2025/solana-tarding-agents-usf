import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { App } from '../app.js';
import { getEnv } from '../config/env.js';
import { AppError } from '../core/errors.js';
import { registerRoutes } from './routes/index.js';

const here = dirname(fileURLToPath(import.meta.url));

export async function createServer(app: App): Promise<FastifyInstance> {
  const env = getEnv();
  const server = Fastify({ logger: false, bodyLimit: 1_048_576 });

  const origins = env.CORS_ORIGINS
    ? env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    // Local only by default. This API can move money; it has no business
    // being reachable from an arbitrary web page.
    : [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/];
  await server.register(cors, { origin: origins });

  server.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      app.logger.warn({ code: error.code, details: error.details }, error.message);
      return reply.status(error.statusCode).send({
        error: error.code,
        message: error.message,
        details: error.details ?? null,
      });
    }
    app.logger.error({ err: error }, 'unhandled request error');
    // Never echo an internal error back to the client: it can carry paths,
    // query fragments, or a provider URL with a key in it.
    return reply.status(500).send({ error: 'INTERNAL', message: 'Something went wrong.' });
  });

  await registerRoutes(server, app);

  // The landing page and the built dashboard, when they exist. Serving them
  // from the API means one command and one port for the whole thing.
  const root = resolve(here, '..', '..', '..', '..');
  const landing = resolve(root, 'site');
  const dashboard = resolve(root, 'apps', 'dashboard', 'dist');

  if (existsSync(landing)) {
    await server.register(fastifyStatic, { root: landing, prefix: '/', decorateReply: true });
  }
  if (existsSync(dashboard)) {
    await server.register(fastifyStatic, {
      root: dashboard,
      prefix: '/app/',
      decorateReply: false,
    });
    // The dashboard is a single-page app, so any unknown /app path is a route
    // inside it rather than a missing file.
    server.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/app')) {
        return reply.type('text/html').sendFile('index.html', dashboard);
      }
      return reply.status(404).send({ error: 'NOT_FOUND', message: 'No such route.' });
    });
  }

  return server;
}
