import pino, { type Logger } from 'pino';
import { getEnv, redact } from '../config/env.js';

/**
 * Structured logging.
 *
 * The redaction list is the second line of defence. Secrets are never meant to
 * be handed to the logger in the first place, but a stray object spread should
 * not be able to print a private key.
 */
export function createLogger(): Logger {
  const env = getEnv();
  const pretty = env.NODE_ENV === 'development';
  return pino({
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'privateKey',
        'secretKey',
        'apiKey',
        'api_key',
        'authorization',
        'headers.authorization',
        'headers["x-api-key"]',
        'env.WALLET_PRIVATE_KEY',
        'env.HELIUS_API_KEY',
        'env.LUNARCRUSH_API_KEY',
        'env.OPENROUTER_API_KEY',
        'env.SOLANA_RPC_API_KEY',
        '*.privateKey',
        '*.secretKey',
      ],
      censor: '[redacted]',
    },
    ...(pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
          },
        }
      : {}),
  });
}

export type { Logger };
export { redact };
