import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { getEnv, hasWallet } from '../config/env.js';
import { SafetyError } from '../core/errors.js';

/**
 * Wallet access.
 *
 * The only place a private key is ever decoded. The keypair is held in memory,
 * never persisted, never logged, and never returned by any API. Callers can
 * ask for the public address freely and for the signer only through
 * `withSigner`, which keeps the object from leaking into a wider scope.
 */
export class WalletService {
  private keypair: Keypair | null = null;
  private loadError: string | null = null;

  constructor() {
    this.load();
  }

  private load(): void {
    const env = getEnv();
    if (!hasWallet(env)) return;
    try {
      const secret = bs58.decode(env.WALLET_PRIVATE_KEY!.trim());
      if (secret.length !== 64) {
        // Guard against a public key or a truncated paste being treated as a
        // secret. Never echo the value itself.
        this.loadError = `Expected a 64 byte secret key, got ${secret.length} bytes.`;
        return;
      }
      this.keypair = Keypair.fromSecretKey(secret);
    } catch {
      this.loadError = 'Could not decode WALLET_PRIVATE_KEY as base58.';
    }
  }

  isAvailable(): boolean {
    return this.keypair !== null;
  }

  /** Safe to expose: a public address is public. */
  publicKey(): string | null {
    return this.keypair?.publicKey.toBase58() ?? null;
  }

  /** Why the wallet failed to load. Never contains any part of the key. */
  error(): string | null {
    return this.loadError;
  }

  /**
   * Run a callback with the signer. The keypair is not returned, so it cannot
   * be stored, serialised or passed on by the caller.
   */
  withSigner<T>(fn: (keypair: Keypair) => T): T {
    if (!this.keypair) {
      throw new SafetyError(
        this.loadError ?? 'No wallet is configured, so nothing can be signed.',
      );
    }
    return fn(this.keypair);
  }
}
