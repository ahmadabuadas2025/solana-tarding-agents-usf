import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';
import { agentRuns, signals } from '../../db/schema.js';

export async function registerAgentRoutes(server: FastifyInstance, app: App): Promise<void> {
  server.get('/agents', async () => {
    const status = app.scheduler.status();
    return [...app.agents.entries()].map(([name, agent]) => {
      const job = status.find((s) => s.name === name);
      const lastRun = app.db.db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.agent, name))
        .orderBy(desc(agentRuns.startedAt))
        .limit(1)
        .get();

      // Aggregate over the recent history rather than the whole table, so the
      // panel stays fast as the log grows.
      const recent = app.db.db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.agent, name))
        .orderBy(desc(agentRuns.startedAt))
        .limit(50)
        .all();

      const scored = recent.filter((r) => r.avgScore != null);
      return {
        id: name,
        bucket: agent.bucket,
        enabled: agent.isEnabled(),
        running: job?.running ?? false,
        intervalSec: Math.round(agent.intervalMs() / 1000),
        lastRunAt: lastRun?.startedAt ?? null,
        lastDurationMs: lastRun?.durationMs ?? null,
        nextRunAt: job?.nextRunAt ?? null,
        lastStatus: lastRun?.status ?? null,
        lastError: lastRun?.error ?? null,
        signalsGenerated: recent.reduce((acc, r) => acc + r.signalsGenerated, 0),
        tokensScanned: recent.reduce((acc, r) => acc + r.tokensScanned, 0),
        rejected: recent.reduce((acc, r) => acc + r.rejected, 0),
        avgScore:
          scored.length > 0 ? scored.reduce((acc, r) => acc + (r.avgScore ?? 0), 0) / scored.length : null,
        skippedRuns: job?.skippedCount ?? 0,
      };
    });
  });

  server.get<{ Params: { id: string } }>('/agents/:id/runs', async (request) => {
    return app.db.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.agent, request.params.id))
      .orderBy(desc(agentRuns.startedAt))
      .limit(50)
      .all();
  });

  /** Trigger a scan by hand. The scheduler's overlap lock still applies. */
  server.post<{ Params: { id: string } }>('/agents/:id/run', async (request, reply) => {
    const result = await app.scheduler.runNow(request.params.id);
    if (!result.ok) return reply.status(409).send({ error: 'JOB_BUSY', message: result.message });
    return { ok: true, message: result.message };
  });

  server.get<{ Querystring: { limit?: string; status?: string; agent?: string } }>(
    '/signals',
    async (request) => {
      const limit = Math.min(Number(request.query.limit ?? 100), 500);
      const conditions = [];
      if (request.query.status) conditions.push(eq(signals.status, request.query.status));
      if (request.query.agent) conditions.push(eq(signals.agent, request.query.agent));
      const where = conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined;
      return app.db.db
        .select()
        .from(signals)
        .where(where)
        .orderBy(desc(signals.createdAt))
        .limit(limit)
        .all();
    },
  );

  /** The decision log: every accepted and refused trade, with its reasons. */
  server.get<{ Querystring: { limit?: string; category?: string; agent?: string } }>(
    '/events',
    async (request) => {
      return app.log.list({
        limit: Number(request.query.limit ?? 100),
        category: request.query.category as never,
        agent: request.query.agent,
      });
    },
  );
}
