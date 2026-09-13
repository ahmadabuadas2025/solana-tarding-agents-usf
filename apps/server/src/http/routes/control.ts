import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';

export async function registerControlRoutes(server: FastifyInstance, app: App): Promise<void> {
  /**
   * The kill switch.
   *
   * Stops new positions immediately. It deliberately does not close anything:
   * a panic button that force-sells into a thin market can do more damage than
   * the thing it was pressed for. Closing is a separate, explicit action.
   */
  server.post<{ Body: { engaged?: boolean } }>('/control/kill-switch', async (request) => {
    const engaged = Boolean(request.body?.engaged);
    app.config.setKillSwitch(engaged, 'api');
    app.log.record({
      level: 'warn',
      category: 'system',
      message: engaged
        ? 'Kill switch engaged. No new positions will be opened.'
        : 'Kill switch released. Trading may resume.',
    });
    return { killSwitch: engaged };
  });

  /** Close every open position at the current mark. Always available. */
  server.post<{ Body: { reason?: string } }>('/control/close-all', async (request) => {
    const reason = request.body?.reason ?? 'Closed by hand from the dashboard.';
    const closed = await app.positionsManager.closeAll(reason);
    app.log.record({
      level: 'warn',
      category: 'system',
      message: `Closed ${closed} position(s) by hand. ${reason}`,
    });
    return { closed };
  });

  /**
   * Switch between paper and live.
   *
   * Asking for live here is not enough on its own: the environment must also
   * carry the confirmation phrase and a wallet, and the response says plainly
   * what is still missing rather than silently staying on paper.
   */
  server.post<{ Body: { mode?: string } }>('/control/mode', async (request, reply) => {
    const mode = request.body?.mode;
    if (mode !== 'paper' && mode !== 'live') {
      return reply.status(400).send({ error: 'BAD_MODE', message: 'Mode must be paper or live.' });
    }
    app.config.update({ mode }, 'api', `mode set to ${mode}`);
    const preflight = app.liveExecutor.preflight();
    const effective = app.config.effectiveMode();

    app.log.record({
      level: 'warn',
      category: 'system',
      message: `Mode set to ${mode}. Effective mode is ${effective}.`,
      payload: { blockers: preflight.problems },
    });

    return {
      requestedMode: mode,
      effectiveMode: effective,
      ready: preflight.ok,
      blockers: preflight.problems,
    };
  });
}
