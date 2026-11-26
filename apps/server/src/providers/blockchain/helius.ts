import type { Chain, TokenOnChainInfo, WalletTrade } from '../../core/types.js';
import { ProviderError } from '../../core/errors.js';
import { HttpClient } from '../http.js';
import type {
  BlockchainProvider,
  TokenSecurityProvider,
  TransactionConfirmation,
} from '../interfaces.js';
import { sleep } from '../http.js';

/**
 * Helius.
 *
 * One vendor covers two seams here: the DAS API gives the token metadata and
 * authorities the security agent needs, and the enhanced-transactions API
 * gives parsed swaps for the copy-trade agent. Both are on the free tier.
 *
 * When no key is present every method returns empty rather than throwing, and
 * `isConfigured()` reports false so the security gate can fail closed.
 */

interface DasAsset {
  id: string;
  content?: { metadata?: { name?: string; symbol?: string } };
  authorities?: Array<{ address: string; scopes?: string[] }>;
  mutable?: boolean;
  ownership?: { owner?: string };
  creators?: Array<{ address: string; verified?: boolean }>;
  token_info?: {
    decimals?: number;
    supply?: number;
    mint_authority?: string | null;
    freeze_authority?: string | null;
  };
}

interface HeliusTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  mint?: string;
  tokenAmount?: number;
}

interface HeliusNativeTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  amount?: number | string;
}

/** Per-account net effect of a transaction. The authoritative SOL delta. */
interface HeliusAccountData {
  account?: string;
  nativeBalanceChange?: number | string;
}

interface HeliusTx {
  signature: string;
  timestamp: number;
  type?: string;
  feePayer?: string;
  tokenTransfers?: HeliusTransfer[];
  nativeTransfers?: HeliusNativeTransfer[];
  accountData?: HeliusAccountData[];
  events?: {
    swap?: {
      tokenInputs?: Array<{ mint?: string; rawTokenAmount?: { tokenAmount?: string; decimals?: number } }>;
      tokenOutputs?: Array<{ mint?: string; rawTokenAmount?: { tokenAmount?: string; decimals?: number } }>;
      nativeInput?: { amount?: string };
      nativeOutput?: { amount?: string };
    };
  };
}

const LAMPORTS_PER_SOL = 1_000_000_000;
/** Wrapped SOL is the quote side of a swap, never the asset being traded. */
const WSOL_MINT = 'So11111111111111111111111111111111111111112';
/** Dollar-pegged quote assets, valued at $1. Never the asset being traded. */
const STABLE_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);
/** A SOL move this small is network fees and rent, not the price of a trade. */
const MIN_SOL_LEG = 0.005;

export class HeliusProvider implements BlockchainProvider, TokenSecurityProvider {
  readonly name = 'helius';
  private readonly http: HttpClient;
  private readonly history: HttpClient;
  private readonly rpc: HttpClient;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly rpcUrl: string,
    private readonly rpcApiKey: string | undefined,
    /** Injected so the copy agent can price a swap without a second vendor. */
    private readonly solPriceUsd: () => Promise<number | null>,
  ) {
    this.http = new HttpClient(this.name, { minIntervalMs: 120, cacheTtlMs: 30_000 });
    // The parsed-history endpoint rate-limits much harder than the RPC ones:
    // at the 120ms spacing above, a discovery run drew repeated HTTP 429s.
    this.history = new HttpClient(this.name, { minIntervalMs: 550 });
    this.rpc = new HttpClient(`${this.name}-rpc`, {
      minIntervalMs: 80,
      headers: rpcApiKey ? { 'x-api-key': rpcApiKey } : {},
    });
  }

  isConfigured(): boolean {
    return typeof this.apiKey === 'string' && this.apiKey.length > 0;
  }

  private dasUrl(): string {
    return `https://mainnet.helius-rpc.com/?api-key=${this.apiKey}`;
  }

  async healthCheck(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    try {
      await this.http.postJson(this.dasUrl(), {
        jsonrpc: '2.0',
        id: 'health',
        method: 'getAsset',
        params: { id: 'So11111111111111111111111111111111111111112' },
      });
      return true;
    } catch {
      return false;
    }
  }

  async getOnChainInfo(address: string, chain: Chain): Promise<TokenOnChainInfo | null> {
    if (!this.isConfigured()) return null;
    let asset: DasAsset | null = null;
    try {
      const res = await this.http.postJson<{ result?: DasAsset }>(this.dasUrl(), {
        jsonrpc: '2.0',
        id: 'asset',
        method: 'getAsset',
        params: { id: address },
      });
      asset = res.result ?? null;
    } catch {
      return null;
    }
    if (!asset) return null;

    const topHolderShares = await this.getTopHolderShares(address, asset.token_info?.supply ?? null);
    const updateAuthority =
      asset.authorities?.find((a) => a.scopes?.includes('full') || a.scopes?.includes('metadata'))
        ?.address ?? null;

    return {
      address,
      chain,
      decimals: asset.token_info?.decimals ?? null,
      supply: asset.token_info?.supply ?? null,
      mintAuthority: asset.token_info?.mint_authority ?? null,
      freezeAuthority: asset.token_info?.freeze_authority ?? null,
      updateAuthority,
      isMutable: asset.mutable ?? null,
      creator: asset.creators?.[0]?.address ?? null,
      createdAt: null,
      holderCount: null,
      topHolderShares,
      // Helius does not expose LP lock state; a dedicated provider can fill
      // this in later without touching the security rules.
      lpLockedFraction: null,
      buyTaxBps: null,
      sellTaxBps: null,
      transferFeeBps: null,
      fetchedAt: Date.now(),
    };
  }

  /**
   * Largest holders as fractions of supply, descending. Empty when unknown.
   *
   * Deliberately called against the Helius endpoint (`this.http`, the same one
   * `getAsset` uses) rather than the generic `rpcUrl`: a plain third-party RPC
   * gateway (Tatum's, in particular) has been observed returning "Invalid
   * response from upstream" for this exact method even though it answers
   * every other call fine. Helius runs full validators behind the same URL
   * the DAS calls already use, so this one query rides along for free.
   */
  private async getTopHolderShares(mint: string, supply: number | null): Promise<number[]> {
    if (!supply || supply <= 0) return [];
    try {
      const res = await this.http.postJson<{
        result?: { value?: Array<{ amount?: string; uiAmount?: number }> };
      }>(this.dasUrl(), {
        jsonrpc: '2.0',
        id: 'largest',
        method: 'getTokenLargestAccounts',
        params: [mint],
      });
      const accounts = res.result?.value ?? [];
      return accounts
        .map((a) => Number(a.amount ?? 0) / supply)
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => b - a);
    } catch {
      return [];
    }
  }

  /**
   * A balance query, against whichever endpoint will actually answer it.
   *
   * Two traps live here, and both of them used to end in a silent zero. The
   * first is the endpoint: a third-party gateway (Tatum's free tier, which is
   * what `rpcUrl` often points at) refuses `getBalance` and
   * `getTokenAccountsByOwner` as paid-plan methods, so these ride the Helius
   * URL the DAS calls already use, exactly as `getTokenLargestAccounts` does.
   *
   * The second is the shape of the refusal: it comes back as HTTP 200 with a
   * JSON-RPC `error` body and no `result`. Reading `result?.value ?? 0` turns
   * that into a confident "you have 0 SOL", which is worse than an error —
   * the dashboard shows an empty wallet and live trading sizes every order
   * against nothing. So a JSON-RPC error is raised, never defaulted.
   */
  private async balanceRpc<T>(id: string, method: string, params: unknown[]): Promise<T> {
    const url = this.isConfigured() ? this.dasUrl() : this.rpcUrl;
    const res = await this.rpc.postJson<{ result?: T; error?: { message?: string } }>(url, {
      jsonrpc: '2.0',
      id,
      method,
      params,
    });
    if (res.error) {
      throw new Error(`${method} was refused by the RPC endpoint: ${res.error.message ?? 'no reason given'}`);
    }
    if (res.result === undefined) {
      throw new Error(`${method} returned no result.`);
    }
    return res.result;
  }

  async getNativeBalance(address: string): Promise<number> {
    const result = await this.balanceRpc<{ value?: number }>('bal', 'getBalance', [address]);
    return (result.value ?? 0) / LAMPORTS_PER_SOL;
  }

  async getTokenBalance(owner: string, mint: string): Promise<number> {
    const result = await this.balanceRpc<{
      value?: Array<{ account?: { data?: { parsed?: { info?: { tokenAmount?: { uiAmount?: number } } } } } }>;
    }>('tokbal', 'getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed' }]);
    const accounts = result.value ?? [];
    return accounts.reduce(
      (acc, a) => acc + (a.account?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0),
      0,
    );
  }

  async getLatestSignature(wallet: string): Promise<string | null> {
    const result = await this.balanceRpc<Array<{ signature?: string }>>(
      'latest-sig',
      'getSignaturesForAddress',
      [wallet, { limit: 1 }],
    );
    return result[0]?.signature ?? null;
  }

  async getWalletTrades(wallet: string, sinceMs: number, limit: number): Promise<WalletTrade[]> {
    if (!this.isConfigured()) return [];
    const txs = await this.swapHistory(wallet, limit);
    const solPrice = await this.requireSolPrice();
    const out: WalletTrade[] = [];
    for (const tx of txs) {
      const trade = tradeFromTx(tx, wallet, solPrice);
      if (trade && trade.timestamp >= sinceMs) out.push(trade);
    }
    return out.sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
  }

  async getRecentPoolTrades(poolAddress: string, limit: number): Promise<WalletTrade[]> {
    if (!this.isConfigured()) return [];
    const txs = await this.swapHistory(poolAddress, limit);
    const solPrice = await this.requireSolPrice();
    const out: WalletTrade[] = [];
    for (const tx of txs) {
      if (!tx.feePayer) continue;
      const trade = tradeFromTx(tx, tx.feePayer, solPrice);
      if (trade) out.push(trade);
    }
    return out;
  }

  /**
   * Parsed swaps touching an address, newest first. Costs 100 Helius credits.
   *
   * Helius answers 404 when a filtered search finds nothing in its window, so
   * that alone means "no swaps". Every other failure is raised: treating an
   * outage as an empty history would make a wallet look inactive.
   */
  private async swapHistory(address: string, limit: number): Promise<HeliusTx[]> {
    try {
      return await this.history.getJson<HeliusTx[]>(
        `https://api.helius.xyz/v0/addresses/${address}/transactions?api-key=${this.apiKey}&type=SWAP&limit=${Math.min(100, limit)}`,
        { cacheTtlMs: 15_000 },
      );
    } catch (err) {
      if (err instanceof ProviderError && (err.details as { status?: number })?.status === 404) return [];
      throw err;
    }
  }

  /** Without a SOL price every trade would be valued at $0, so refuse to guess. */
  private async requireSolPrice(): Promise<number> {
    const price = await this.solPriceUsd();
    if (!price || price <= 0) throw new Error('SOL price is unavailable, so swaps cannot be valued.');
    return price;
  }

  async confirmTransaction(signature: string, timeoutMs: number): Promise<TransactionConfirmation> {
    const deadline = Date.now() + timeoutMs;
    // Poll rather than subscribe: the RPC gateway may not carry websockets,
    // and a poll is honest about the timeout.
    while (Date.now() < deadline) {
      try {
        const res = await this.rpc.postJson<{
          result?: {
            value?: Array<{
              slot?: number;
              confirmationStatus?: string;
              err?: unknown;
            } | null>;
          };
        }>(this.rpcUrl, {
          jsonrpc: '2.0',
          id: 'sig',
          method: 'getSignatureStatuses',
          params: [[signature], { searchTransactionHistory: true }],
        });
        const status = res.result?.value?.[0];
        if (status) {
          if (status.err) {
            return { confirmed: false, slot: status.slot ?? null, error: JSON.stringify(status.err) };
          }
          if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
            return { confirmed: true, slot: status.slot ?? null, error: null };
          }
        }
      } catch {
        // Transport blip: keep polling until the deadline.
      }
      await sleep(1_500);
    }
    return { confirmed: false, slot: null, error: 'confirmation timeout' };
  }
}

/** One wallet's trade from a parsed transaction, or null if it is not a trade we can value. */
function tradeFromTx(tx: HeliusTx, wallet: string, solPrice: number): WalletTrade | null {
  const timestamp = (tx.timestamp ?? 0) * 1000;
  const swap = tx.events?.swap;
  if (swap) {
    // A swap that spends SOL and receives a token is a buy of that token.
    // A swap that spends a token and receives SOL is a sell of it.
    const nativeIn = Number(swap.nativeInput?.amount ?? 0) / LAMPORTS_PER_SOL;
    const nativeOut = Number(swap.nativeOutput?.amount ?? 0) / LAMPORTS_PER_SOL;
    const tokenOut = swap.tokenOutputs?.[0];
    const tokenIn = swap.tokenInputs?.[0];

    if (nativeIn > 0 && tokenOut?.mint && !isQuoteMint(tokenOut.mint)) {
      return trade(tx, wallet, tokenOut.mint, 'buy', rawToUi(tokenOut.rawTokenAmount), nativeIn * solPrice, timestamp);
    }
    if (nativeOut > 0 && tokenIn?.mint && !isQuoteMint(tokenIn.mint)) {
      return trade(tx, wallet, tokenIn.mint, 'sell', rawToUi(tokenIn.rawTokenAmount), nativeOut * solPrice, timestamp);
    }
  }
  // Helius only fills in `events.swap` for the venues it decodes, and has no
  // SOL leg to report for a stablecoin swap. Pump.fun, Pump AMM and the OKX
  // router arrive with `events` empty, so read the legs from the raw transfers.
  return tradeFromTransfers(tx, wallet, solPrice, timestamp);
}

/**
 * Reconstruct a swap from its raw transfers.
 *
 * A stablecoin or wrapped-SOL leg is the price when there is one. Otherwise
 * the SOL leg comes from the wallet's own `nativeBalanceChange`, not from
 * `nativeTransfers`: on a pump.fun *sell* the proceeds never appear as an
 * incoming native transfer at all, so reading the transfer list reported a
 * 0.498 SOL sale as 0.002 SOL. The balance delta is also net of fees and rent,
 * which is what the wallet actually gained or lost.
 *
 * Token-for-token swaps have no quote leg and are skipped. Their only SOL
 * movement is the network fee, and pricing the trade off that once produced
 * returns in the millions of percent, which ranked those wallets at the top.
 */
function tradeFromTransfers(
  tx: HeliusTx,
  wallet: string,
  solPrice: number,
  timestamp: number,
): WalletTrade | null {
  const transfers = (tx.tokenTransfers ?? []).filter((t) => t.mint);
  const sent = transfers.filter((t) => t.fromUserAccount === wallet);
  const received = transfers.filter((t) => t.toUserAccount === wallet);
  const sentAsset = sent.find((t) => !isQuoteMint(t.mint!));
  const receivedAsset = received.find((t) => !isQuoteMint(t.mint!));
  if (sentAsset && receivedAsset) return null;
  const leg = receivedAsset ?? sentAsset;
  if (!leg?.mint) return null;

  const buying = leg === receivedAsset;
  let amountUsd = quoteValueUsd(buying ? sent : received, solPrice);
  if (amountUsd === 0) {
    const delta = Number(
      (tx.accountData ?? []).find((a) => a.account === wallet)?.nativeBalanceChange ?? 0,
    );
    if (!Number.isFinite(delta) || (buying ? delta >= 0 : delta <= 0)) return null;
    const sol = Math.abs(delta) / LAMPORTS_PER_SOL;
    if (sol < MIN_SOL_LEG) return null;
    amountUsd = sol * solPrice;
  }

  return trade(tx, wallet, leg.mint, buying ? 'buy' : 'sell', Math.abs(Number(leg.tokenAmount) || 0), amountUsd, timestamp);
}

function trade(
  tx: HeliusTx,
  wallet: string,
  tokenAddress: string,
  side: 'buy' | 'sell',
  amountTokens: number,
  amountUsd: number,
  timestamp: number,
): WalletTrade {
  return {
    signature: tx.signature,
    wallet,
    tokenAddress,
    side,
    amountTokens,
    amountUsd,
    priceUsd: amountTokens > 0 ? amountUsd / amountTokens : null,
    timestamp,
  };
}

function isQuoteMint(mint: string): boolean {
  return mint === WSOL_MINT || STABLE_MINTS.has(mint);
}

function quoteValueUsd(transfers: HeliusTransfer[], solPrice: number): number {
  return transfers.reduce((total, t) => {
    const amount = Math.abs(Number(t.tokenAmount) || 0);
    if (t.mint === WSOL_MINT) return total + amount * solPrice;
    return STABLE_MINTS.has(t.mint!) ? total + amount : total;
  }, 0);
}

function rawToUi(raw: { tokenAmount?: string; decimals?: number } | undefined): number {
  if (!raw?.tokenAmount) return 0;
  const decimals = raw.decimals ?? 0;
  const value = Number(raw.tokenAmount);
  if (!Number.isFinite(value)) return 0;
  return value / 10 ** decimals;
}
