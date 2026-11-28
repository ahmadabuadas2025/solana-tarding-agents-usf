import { HttpClient } from '../http.js';
import type { LlmProvider } from '../interfaces.js';

/**
 * OpenRouter.
 *
 * Used for one thing only: turning a decision the engine already made into a
 * sentence a person can read. It never decides whether to trade, never sees a
 * private key, and every failure returns null so the deterministic reason
 * string stands on its own.
 */

const BASE = 'https://openrouter.ai/api/v1';

/**
 * Free models come and go on OpenRouter. When the configured model is gone
 * (HTTP 404) or answers with nothing, the next one in this list is tried.
 * Named models come first because OpenRouter's free router picks at random
 * and often lands on a reasoning model that spends its budget thinking.
 * The first model that answers is kept for the rest of the session.
 */
export const FALLBACK_MODELS = ['google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'openrouter/free'];
export const FALLBACK_MODEL = 'openrouter/free';

export class OpenRouterProvider implements LlmProvider {
  readonly name = 'openrouter';
  private readonly http: HttpClient;
  private model: string;

  constructor(
    private readonly apiKey: string | undefined,
    model: string,
  ) {
    this.model = model;
    this.http = new HttpClient(this.name, {
      minIntervalMs: 1_500,
      timeoutMs: 25_000,
      maxRetries: 1,
      headers: apiKey
        ? {
            authorization: `Bearer ${apiKey}`,
            'x-title': 'USF Solana Trading Bot',
          }
        : {},
    });
  }

  isConfigured(): boolean {
    return typeof this.apiKey === 'string' && this.apiKey.length > 0;
  }

  async healthCheck(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const reply = await this.explain('Reply with the single word: ready', 8);
    return reply !== null;
  }

  async explain(prompt: string, maxTokens = 220, options: { system?: string } = {}): Promise<string | null> {
    if (!this.isConfigured()) return null;
    const system =
      options.system ??
      'You explain automated crypto trading decisions in plain language. ' +
        'Use at most three short sentences. State only what the given data supports. ' +
        'Never give financial advice and never invent numbers that are not provided.';
    const ask = async (model: string) => {
      const res = await this.http.postJson<{
        choices?: Array<{ message?: { content?: string } }>;
      }>(`${BASE}/chat/completions`, {
        model,
        max_tokens: maxTokens,
        temperature: 0.2,
        // Free models are often reasoning models; keep the thinking short and
        // out of the reply, or it can use up the whole token budget.
        reasoning: { effort: 'low', exclude: true },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      });
      const text = res.choices?.[0]?.message?.content?.trim();
      return text && text.length > 0 ? text : null;
    };
    const candidates = [this.model, ...FALLBACK_MODELS.filter((m) => m !== this.model)];
    for (const model of candidates) {
      try {
        const text = (await ask(model)) ?? (model === FALLBACK_MODEL ? await ask(model) : null);
        if (text) {
          this.model = model;
          return text;
        }
      } catch (err) {
        const status = (err as { details?: { status?: number } })?.details?.status;
        // A missing model (404) or a busy free model (429, limited per model)
        // moves on to the next. Anything else, such as a bad key, would fail
        // the same way on every model.
        if (status !== 404 && status !== 429) return null;
      }
    }
    return null;
  }

}
