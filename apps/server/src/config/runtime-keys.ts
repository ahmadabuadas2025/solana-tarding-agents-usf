import type { SecretStore } from '../wallet/key-store.js';
import {
  getFileEnv,
  RUNTIME_KEYS,
  setRuntimeOverrides,
  validateRuntimeKey,
  type RuntimeKey,
} from './env.js';

/**
 * API keys entered in the console.
 *
 * They are stored in the same AES-256-GCM secret store as the wallet key and
 * layered over `.env`: a saved value wins, a cleared one falls back to
 * `.env`. Nothing here ever returns a value, only whether one is set and
 * where it came from.
 */

const PREFIX = 'env:';

export const RUNTIME_KEY_LABELS: Record<RuntimeKey, { label: string; secret: boolean; hint: string }> = {
  HELIUS_API_KEY: { label: 'Helius API key', secret: true, hint: 'Wallet history and token security. Needed for copy trading.' },
  SOLANA_RPC_URL: { label: 'Solana RPC URL', secret: false, hint: 'Used to send live transactions and read balances.' },
  SOLANA_RPC_API_KEY: { label: 'Solana RPC API key', secret: true, hint: 'Only for RPCs that take the key in a header, such as Tatum.' },
  LUNARCRUSH_API_KEY: { label: 'LunarCrush API key', secret: true, hint: 'Optional. Social data; the free news feed is used without it.' },
  OPENROUTER_API_KEY: { label: 'OpenRouter API key', secret: true, hint: 'Optional. Plain-English trade explanations.' },
  OPENROUTER_MODEL: { label: 'OpenRouter model', secret: false, hint: 'Optional. The model used for explanations.' },
};

export interface RuntimeKeyStatus {
  name: RuntimeKey;
  label: string;
  hint: string;
  secret: boolean;
  /** Where the value in use comes from. */
  source: 'console' | 'env' | null;
}

export class RuntimeKeys {
  constructor(private readonly secrets: SecretStore) {}

  /** Apply whatever was saved in the console. Called at boot and after every save. */
  load(): void {
    const values: Partial<Record<RuntimeKey, string>> = {};
    for (const key of RUNTIME_KEYS) {
      const value = this.secrets.get(PREFIX + key);
      // A stored value that no longer validates is ignored rather than
      // allowed to break the whole environment.
      if (value && validateRuntimeKey(key, value) === null) values[key] = value;
    }
    setRuntimeOverrides(values);
  }

  describe(): RuntimeKeyStatus[] {
    const file = getFileEnv() as unknown as Record<string, unknown>;
    return RUNTIME_KEYS.map((name) => {
      const meta = RUNTIME_KEY_LABELS[name];
      const inConsole = Boolean(this.secrets.get(PREFIX + name));
      const fileValue = file[name];
      // RPC URL and model always have a default, which is not "set in .env".
      const inEnv = typeof process.env[name] === 'string' && process.env[name] !== '' && Boolean(fileValue);
      return {
        name,
        label: meta.label,
        hint: meta.hint,
        secret: meta.secret,
        source: inConsole ? 'console' : inEnv ? 'env' : null,
      };
    });
  }

  /** Throw if any value would be rejected by `save`, without writing anything. */
  check(values: Partial<Record<string, string>>): void {
    const errors = RUNTIME_KEYS.flatMap((key) => {
      const raw = values[key];
      if (typeof raw !== 'string' || raw.trim() === '') return [];
      const error = validateRuntimeKey(key, raw.trim());
      return error ? [error] : [];
    });
    if (errors.length > 0) throw new RuntimeKeyError(errors.join(' '));
  }

  /**
   * Save values. An empty string clears the console value (falling back to
   * `.env`); a key that is absent is left alone. Everything is validated
   * before anything is written, so a bad paste changes nothing.
   */
  save(values: Partial<Record<string, string>>): { saved: RuntimeKey[]; cleared: RuntimeKey[] } {
    const errors: string[] = [];
    const toSet: Array<[RuntimeKey, string]> = [];
    const toClear: RuntimeKey[] = [];
    for (const key of RUNTIME_KEYS) {
      const raw = values[key];
      if (typeof raw !== 'string') continue;
      const value = raw.trim();
      if (value === '') {
        toClear.push(key);
        continue;
      }
      const error = validateRuntimeKey(key, value);
      if (error) errors.push(error);
      else toSet.push([key, value]);
    }
    if (errors.length > 0) throw new RuntimeKeyError(errors.join(' '));
    for (const [key, value] of toSet) this.secrets.set(PREFIX + key, value);
    for (const key of toClear) this.secrets.delete(PREFIX + key);
    this.load();
    return { saved: toSet.map(([k]) => k), cleared: toClear };
  }
}

export class RuntimeKeyError extends Error {}
