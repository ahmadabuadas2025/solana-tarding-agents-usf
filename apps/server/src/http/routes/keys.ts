import type { FastifyInstance } from 'fastify';
import type { App } from '../../app.js';
import { RuntimeKeyError } from '../../config/runtime-keys.js';
import { RUNTIME_KEYS } from '../../config/env.js';
import { SafetyError } from '../../core/errors.js';

/**
 * API keys entered in the console, or uploaded as a `.env` file.
 *
 * Write-only like the wallet key: responses say which keys are set and where
 * from, never a value. A whole `.env` can be sent at once; the wallet key in
 * it is routed to the encrypted wallet store, and machine-level settings
 * (PORT, DATABASE_URL, CORS_ORIGINS, API_TOKEN...) are reported back as
 * ignored, because changing them from a browser is not safe.
 */
export async function registerKeyRoutes(server: FastifyInstance, app: App): Promise<void> {
  server.get('/settings/keys', async () => ({
    keys: app.runtimeKeys.describe(),
    wallet: app.wallet.describe(),
  }));

  server.put<{ Body: { values?: Record<string, unknown> } }>('/settings/keys', async (request, reply) => {
    const input = request.body?.values;
    if (!input || typeof input !== 'object') {
      return reply.status(400).send({ error: 'MISSING_VALUES', message: 'Send the keys as values.' });
    }
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === 'string') values[k.trim()] = v;
    }

    const known = new Set<string>([...RUNTIME_KEYS, 'WALLET_PRIVATE_KEY']);
    const ignored = Object.keys(values).filter((k) => !known.has(k));

    // Validate the wallet key first, so a bad one rejects the whole request
    // before any API key is written.
    const walletKey = values.WALLET_PRIVATE_KEY?.trim();
    let walletSaved: string | null = null;
    try {
      app.runtimeKeys.check(values);
      if (walletKey) walletSaved = app.wallet.save(walletKey);
      const result = app.runtimeKeys.save(values);
      app.reloadProviders();
      app.log.record({
        level: 'warn',
        category: 'system',
        message:
          `API keys updated from the console: ${[...result.saved, ...(walletSaved ? ['WALLET_PRIVATE_KEY'] : [])].join(', ') || 'none'}` +
          (result.cleared.length ? `; cleared ${result.cleared.join(', ')}` : '') + '.',
      });
      return {
        saved: result.saved,
        cleared: result.cleared,
        walletAddress: walletSaved,
        ignored,
        keys: app.runtimeKeys.describe(),
        wallet: app.wallet.describe(),
      };
    } catch (err) {
      if (err instanceof RuntimeKeyError || err instanceof SafetyError) {
        return reply.status(400).send({ error: 'INVALID_KEY', message: err.message });
      }
      throw err;
    }
  });
}
