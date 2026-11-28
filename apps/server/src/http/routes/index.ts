import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getEnv } from '../../config/env.js';
import type { App } from '../../app.js';
import { registerHealthRoutes } from './health.js';
import { registerPortfolioRoutes } from './portfolio.js';
import { registerAgentRoutes } from './agents.js';
import { registerTokenRoutes } from './tokens.js';
import { registerTradeRoutes } from './trades.js';
import { registerConfigRoutes } from './config.js';
import { registerControlRoutes } from './control.js';
import { registerActivityRoutes } from './activity.js';
import { registerWalletRoutes } from './wallet.js';
import { registerKeyRoutes } from './keys.js';
import { registerReviewRoutes } from './review.js';

export async function registerRoutes(server: FastifyInstance, app: App): Promise<void> {
  await server.register(
    async (api) => {
      const token = getEnv().API_TOKEN;
      if (token) {
        // Compare digests so the check takes the same time whatever was sent.
        const expected = createHash('sha256').update(token).digest();
        api.addHook('onRequest', async (request, reply) => {
          // Health stays public so an uptime check or the landing page's
          // version stamp works without the secret. It reveals no state.
          if (request.method === 'OPTIONS' || request.url.split('?')[0] === '/api/health') return;
          const header = request.headers.authorization ?? '';
          const sent = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
          const ok = sent.length > 0 && timingSafeEqual(createHash('sha256').update(sent).digest(), expected);
          if (!ok) {
            return reply.status(401).send({
              error: 'UNAUTHORIZED',
              message: 'This server needs an access token. Add it under Server connection.',
            });
          }
        });
      }
      await registerHealthRoutes(api, app);
      await registerPortfolioRoutes(api, app);
      await registerAgentRoutes(api, app);
      await registerTokenRoutes(api, app);
      await registerTradeRoutes(api, app);
      await registerConfigRoutes(api, app);
      await registerControlRoutes(api, app);
      await registerActivityRoutes(api, app);
      await registerWalletRoutes(api, app);
      await registerKeyRoutes(api, app);
      await registerReviewRoutes(api, app);
    },
    { prefix: '/api' },
  );
}
