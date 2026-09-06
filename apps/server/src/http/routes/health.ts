import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';
import { describeEnv } from '../../config/env.js';
import { checkProviderHealth } from '../../providers/registry.js';

export async function registerHealthRoutes(server: FastifyInstance, app: App): Promise<void> {
  server.get('/health', async () => ({ ok: true, at: Date.now() }));

  /**
   * The status panel. Reports what is wired without ever reporting a value:
   * `describeEnv` returns presence booleans only.
   */
  server.get<{ Querystring: { probe?: string } }>('/status', async (request) => {
    const probe = request.query.probe === 'true';
    const env = describeEnv();
    const providers = await checkProviderHealth(app.providers, probe);
    const preflight = app.liveExecutor.preflight();

    return {
      mode: app.config.effectiveMode(),
      configuredMode: app.config.get().mode,
      liveArmed: env.liveArmed,
      liveReady: preflight.ok,
      liveBlockers: preflight.problems,
      killSwitch: app.config.get().risk.killSwitch,
      wallet: {
        configured: env.walletConfigured,
        // The public address is public; the key never leaves WalletService.
        address: app.wallet.publicKey(),
        error: app.wallet.error(),
      },
      providers,
      tokensTracked: app.repo.count(),
      scheduler: app.scheduler.status(),
      version: app.config.get().version,
    };
  });
}
