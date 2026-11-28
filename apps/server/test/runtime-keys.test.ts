import { afterEach, describe, expect, it } from 'vitest';
import { getEnv, setRuntimeOverrides } from '../src/config/env.js';
import { RuntimeKeyError } from '../src/config/runtime-keys.js';
import { OpenRouterProvider } from '../src/providers/llm/openrouter.js';
import { swappable } from '../src/providers/swappable.js';
import { makeTestApp } from './helpers.js';

afterEach(() => setRuntimeOverrides({}));

describe('API keys entered in the console', () => {
  it('layers saved keys over the environment and clears back to it', async () => {
    const app = makeTestApp();
    try {
      expect(getEnv().HELIUS_API_KEY).toBeUndefined();
      app.runtimeKeys.save({ HELIUS_API_KEY: 'helius-test-key', OPENROUTER_MODEL: 'some/model' });
      expect(getEnv().HELIUS_API_KEY).toBe('helius-test-key');
      expect(getEnv().OPENROUTER_MODEL).toBe('some/model');
      const status = app.runtimeKeys.describe();
      expect(status.find((k) => k.name === 'HELIUS_API_KEY')?.source).toBe('console');
      // No value is ever part of the description.
      expect(JSON.stringify(status)).not.toContain('helius-test-key');

      app.runtimeKeys.save({ HELIUS_API_KEY: '' });
      expect(getEnv().HELIUS_API_KEY).toBeUndefined();
    } finally {
      await app.shutdown();
    }
  });

  it('rejects an invalid value without writing anything', async () => {
    const app = makeTestApp();
    try {
      expect(() =>
        app.runtimeKeys.save({ HELIUS_API_KEY: 'fine', SOLANA_RPC_URL: 'not a url' }),
      ).toThrow(RuntimeKeyError);
      expect(getEnv().HELIUS_API_KEY).toBeUndefined();
    } finally {
      await app.shutdown();
    }
  });

  it('points an existing provider handle at the rebuilt instance', () => {
    const handle = swappable(new OpenRouterProvider(undefined, 'm'));
    const held = handle.proxy;
    expect(held.isConfigured()).toBe(false);
    handle.set(new OpenRouterProvider('or-test-key', 'm'));
    expect(held.isConfigured()).toBe(true);
    expect(held.name).toBe('openrouter');
  });
});
