import { afterEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_MODELS, OpenRouterProvider } from '../src/providers/llm/openrouter.js';

afterEach(() => vi.unstubAllGlobals());

describe('OpenRouter', () => {
  it('falls back to a working free model when the configured model no longer exists', async () => {
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string };
      models.push(body.model);
      if (body.model !== FALLBACK_MODELS[0]) return new Response('{"error":"No endpoints found"}', { status: 404 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'A review.' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }));
    const llm = new OpenRouterProvider('key', 'retired/model:free');
    expect(await llm.explain('hi')).toBe('A review.');
    expect(models).toEqual(['retired/model:free', FALLBACK_MODELS[0]]);
    // The fallback sticks, so later calls do not pay for the 404 again.
    await llm.explain('again');
    expect(models.at(-1)).toBe(FALLBACK_MODELS[0]);
    expect(models).toHaveLength(3);
  });

  it('moves past a rate-limited model, and stops on an auth error', async () => {
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string };
      models.push(body.model);
      if (body.model === FALLBACK_MODELS[0]) return new Response('{}', { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    }));
    const llm = new OpenRouterProvider('key', FALLBACK_MODELS[0]!);
    expect(await llm.explain('hi')).toBe('ok');
    expect(models.at(-1)).toBe(FALLBACK_MODELS[1]);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    const bad = new OpenRouterProvider('wrong', 'some/model');
    expect(await bad.explain('hi')).toBeNull();
  });
});
