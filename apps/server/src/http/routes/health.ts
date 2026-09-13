import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';
import { describeEnv } from '../../config/env.js';
import { checkProviderHealth } from '../../providers/registry.js';
import { APP_VERSION, STARTED_AT } from '../../core/version.js';

export async function registerHealthRoutes(server: FastifyInstance, app: App): Promise<void> {
  server.get('/health', async () => ({
    ok: true,
    at: Date.now(),
    appVersion: APP_VERSION,
  }));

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
      // The build that is running, so a stale bundle is obvious rather than
      // something to guess at.
      appVersion: APP_VERSION,
      startedAt: STARTED_AT,
      // The configuration document's own revision, bumped on every edit.
      configVersion: app.config.get().version,
    };
  });
}
