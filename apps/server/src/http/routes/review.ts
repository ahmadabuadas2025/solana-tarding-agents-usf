import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';

/** The daily review agent: its reports, a manual run, and reverting a review's changes. */
export async function registerReviewRoutes(server: FastifyInstance, app: App): Promise<void> {
  server.get<{ Querystring: { limit?: string } }>('/review', async (request) => {
    const limit = Math.min(60, Math.max(1, Number(request.query.limit ?? 20) || 20));
    return { reports: app.review.latest(limit), config: app.config.get().review };
  });

  server.post('/review/run', async () => app.review.run('manual'));

  server.post<{ Params: { id: string } }>('/review/:id/revert', async (request, reply) => {
    const report = app.review.revert(Number(request.params.id));
    if (!report) return reply.status(404).send({ error: 'NOT_FOUND', message: 'No such review.' });
    return report;
  });
}
