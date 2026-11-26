import { and, desc, eq, inArray } from 'drizzle-orm';
import type { ConfigService } from '../../config/config-service.js';
import type { TradingConfig } from '../../config/schema.js';
import type { Clock } from '../../core/clock.js';
import type { TraderScore, WalletTrade } from '../../core/types.js';
import type { Db } from '../../db/client.js';
import { agentRuns, traders } from '../../db/schema.js';
import type { MarketService } from '../../market/market-service.js';
import type { DecisionLog } from '../../observability/decision-log.js';
import type { BlockchainProvider } from '../../providers/interfaces.js';
import { computeTraderStats, scoreTrader, type TraderStats } from './trader-scoring.js';

type CopyTradeConfig = TradingConfig['agents']['copy_trade'];
type AutoDiscoveryConfig = CopyTradeConfig['autoDiscovery'];
type FollowedWallet = CopyTradeConfig['followedWallets'][number];

export const DISCOVERY_RUN_NAME = 'wallet_discovery';

/** Stable, wrapped and liquid-staked assets draw arbitrage and treasury flow, not stock pickers. */
const NON_DIRECTIONAL_SYMBOL =
  /(^|[-_])USD|USD[CT1]?$|^(W?SOL|\w*SOL|DAI|WETH|WBTC|\w*BTC|\w*ETH|EURC)$/i;

/** Flags that mean a wallet's results could not be reproduced by copying it. */
const DISQUALIFYING_FLAGS = new Set(['LIKELY_AUTOMATED', 'HOLD_TOO_SHORT_TO_COPY', 'SEVERE_DRAWDOWN']);

/** A return averaging above this is bad price data, not a trader. */
const MAX_PLAUSIBLE_AVG_RETURN_PCT = 2_000;

export interface RankedWallet {
  address: string;
  score: number;
  winRate: number;
  avgReturnPct: number;
  realizedPnlUsd: number;
  closedTrades: number;
  reason: string;
}

export interface DiscoveryNotes {
  tokensSampled: number;
  candidatesSeen: number;
  candidatesScored: number;
  /** The wallets that qualified, best first. */
  ranked: RankedWallet[];
  followed: string[];
  added: string[];
  removed: string[];
  /** How many candidates each rule turned away. */
  rejections: Record<string, number>;
}

export interface DiscoveryStatus {
  running: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
  nextRunAt: number | null;
  notes: DiscoveryNotes | null;
}

/** Why a wallet may not be followed, or null when it may. Pure so it can be tested directly. */
export function disqualification(
  stats: TraderStats,
  score: TraderScore,
  latestTradeAt: number | null,
  cfg: AutoDiscoveryConfig,
  minTraderScore: number,
  now: number,
): string | null {
  if (latestTradeAt === null || now - latestTradeAt > cfg.maxInactiveHours * 3_600_000) return 'inactive';
  if (stats.closedCount < cfg.minClosedTrades) return 'too few completed trades';
  if (score.flags.some((f) => DISQUALIFYING_FLAGS.has(f.code))) return 'not copyable';
  if ((stats.avgReturnPct ?? 0) > MAX_PLAUSIBLE_AVG_RETURN_PCT) return 'implausible returns';
  if ((stats.winRate ?? 0) < cfg.minWinRate) return 'win rate too low';
  if (stats.realizedPnlUsd <= cfg.minRealizedPnlUsd) return 'not profitable';
  // A wallet below the copy floor would be polled forever and never copied.
  if (score.overall < minTraderScore) return 'score below copy floor';
  return null;
}

/**
 * Wallet Discovery.
 *
 * Solana has no public "best traders" list, so this builds one from the chain:
 * sample who has just traded the most active tokens, read each promising
 * wallet's own history, and keep the ones with a record worth copying.
 *
 * It only chooses wallets. Every copied trade still goes through the trader,
 * token, security and risk gates.
 */
export class WalletDiscovery {
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly config: ConfigService,
    private readonly market: MarketService,
    private readonly blockchain: BlockchainProvider,
    private readonly log: DecisionLog,
    private readonly clock: Clock,
  ) {}

  isEnabled(): boolean {
    const cfg = this.config.get().agents.copy_trade;
    return cfg.enabled && cfg.autoDiscovery.enabled && this.blockchain.isConfigured();
  }

  /**
   * Whether a run is owed. Read from the run history rather than a timer, so a
   * restart neither repeats a run that just happened nor resets the 24 hours.
   */
  isDue(): boolean {
    const last = this.lastCompletedAt();
    if (last === null) return true;
    const { intervalHours } = this.config.get().agents.copy_trade.autoDiscovery;
    return this.clock.now() - last >= intervalHours * 3_600_000;
  }

  isRunning(): boolean {
    return this.running;
  }

  status(): DiscoveryStatus {
    const last = this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.agent, DISCOVERY_RUN_NAME))
      .orderBy(desc(agentRuns.startedAt))
      .limit(1)
      .get();
    const lastCompleted = this.lastCompletedRun();
    const { intervalHours } = this.config.get().agents.copy_trade.autoDiscovery;
    return {
      running: this.running,
      lastRunAt: last?.startedAt ?? null,
      lastStatus: last?.status ?? null,
      lastError: last?.error ?? null,
      nextRunAt: lastCompleted ? lastCompleted.startedAt + intervalHours * 3_600_000 : null,
      notes: (lastCompleted?.notes as DiscoveryNotes | null | undefined) ?? null,
    };
  }

  private lastCompletedRun() {
    return this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.agent, DISCOVERY_RUN_NAME), eq(agentRuns.status, 'ok')))
      .orderBy(desc(agentRuns.startedAt))
      .limit(1)
      .get();
  }

  private lastCompletedAt(): number | null {
    return this.lastCompletedRun()?.startedAt ?? null;
  }

  /** One discovery pass. A failure records itself and leaves the wallet list alone. */
  async run(): Promise<DiscoveryNotes> {
    if (this.running) throw new Error('Wallet discovery is already running.');
    this.running = true;
    const startedAt = this.clock.now();
    const runRow = this.db
      .insert(agentRuns)
      .values({ agent: DISCOVERY_RUN_NAME, status: 'running', startedAt })
      .returning({ id: agentRuns.id })
      .get();

    try {
      const notes = await this.discover();
      const finishedAt = this.clock.now();
      this.db
        .update(agentRuns)
        .set({
          status: 'ok',
          finishedAt,
          durationMs: finishedAt - startedAt,
          tokensScanned: notes.candidatesScored,
          rejected: notes.candidatesScored - notes.ranked.length,
          notes: notes as unknown as Record<string, unknown>,
        })
        .where(eq(agentRuns.id, runRow.id))
        .run();
      return notes;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const finishedAt = this.clock.now();
      this.db
        .update(agentRuns)
        .set({ status: 'error', finishedAt, durationMs: finishedAt - startedAt, error: message })
        .where(eq(agentRuns.id, runRow.id))
        .run();
      this.log.record({
        level: 'error',
        category: 'signal',
        agent: 'copy_trade',
        message: `Wallet discovery failed, so the followed wallets were left unchanged: ${message}`,
      });
      throw err;
    } finally {
      this.running = false;
    }
  }

  private async discover(): Promise<DiscoveryNotes> {
    const copyCfg = this.config.get().agents.copy_trade;
    const cfg = copyCfg.autoDiscovery;
    const now = this.clock.now();

    const tokens = (await this.market.discover())
      .filter((t) => t.pairAddress && !NON_DIRECTIONAL_SYMBOL.test(t.symbol))
      .slice(0, cfg.maxTokens);

    const sampled = new Map<string, { tokens: Set<string>; largestUsd: number }>();
    let tokensSampled = 0;
    let lastError: unknown = null;
    for (const token of tokens) {
      let trades: WalletTrade[];
      try {
        trades = await this.blockchain.getRecentPoolTrades(token.pairAddress!, 100);
      } catch (err) {
        lastError = err;
        continue;
      }
      tokensSampled += 1;
      for (const trade of trades) {
        const entry = sampled.get(trade.wallet) ?? { tokens: new Set(), largestUsd: 0 };
        entry.tokens.add(token.address);
        entry.largestUsd = Math.max(entry.largestUsd, trade.amountUsd);
        sampled.set(trade.wallet, entry);
      }
    }
    if (tokensSampled === 0) {
      const detail = lastError instanceof Error ? lastError.message : 'no tradable tokens were found';
      throw new Error(`Could not sample any token's traders: ${detail}`);
    }

    // Reading a wallet's history is the expensive step, so spend it on wallets
    // active across several tokens at a size that could actually be copied.
    const incumbents = copyCfg.followedWallets
      .filter((w) => w.source === 'auto' && w.enabled)
      .map((w) => w.address);
    const excluded = new Set(
      copyCfg.followedWallets.filter((w) => w.source !== 'auto' || !w.enabled).map((w) => w.address),
    );
    const shortlist = [...sampled.entries()]
      .filter(([wallet, s]) => !excluded.has(wallet) && s.largestUsd >= copyCfg.minTradeUsdToCopy)
      .sort((a, b) => b[1].tokens.size - a[1].tokens.size || b[1].largestUsd - a[1].largestUsd)
      .map(([wallet]) => wallet)
      .slice(0, Math.max(0, cfg.maxCandidates - incumbents.length));
    const candidates = [...new Set([...incumbents, ...shortlist])];

    const since = now - cfg.lookbackDays * 86_400_000;
    const ranked: RankedWallet[] = [];
    const rejections: Record<string, number> = {};
    let candidatesScored = 0;
    for (const address of candidates) {
      let trades: WalletTrade[];
      try {
        trades = await this.blockchain.getWalletTrades(address, since, 100);
      } catch {
        rejections['history unavailable'] = (rejections['history unavailable'] ?? 0) + 1;
        continue;
      }
      candidatesScored += 1;
      const stats = computeTraderStats(trades);
      const score = scoreTrader(address, trades, { now, minClosedTrades: cfg.minClosedTrades });
      const latestTradeAt = trades.reduce<number | null>((m, t) => Math.max(m ?? 0, t.timestamp), null);
      const refusal = disqualification(stats, score, latestTradeAt, cfg, copyCfg.minTraderScore, now);
      if (refusal) {
        rejections[refusal] = (rejections[refusal] ?? 0) + 1;
        continue;
      }
      ranked.push({
        address,
        score: score.overall,
        winRate: stats.winRate ?? 0,
        avgReturnPct: stats.avgReturnPct ?? 0,
        realizedPnlUsd: stats.realizedPnlUsd,
        closedTrades: stats.closedCount,
        reason: score.reason,
      });
    }
    // Every wallet here already cleared the quality bar, so "top" means most
    // profitable. Sorting by score favours wallets making $1 very consistently.
    ranked.sort((a, b) => b.realizedPnlUsd - a.realizedPnlUsd);

    const change = this.applyRanking(ranked.slice(0, cfg.topN));
    const notes: DiscoveryNotes = {
      tokensSampled,
      candidatesSeen: sampled.size,
      candidatesScored,
      ranked: ranked.slice(0, 25),
      ...change,
      rejections,
    };

    this.log.record({
      level: ranked.length === 0 ? 'warn' : 'info',
      category: 'signal',
      agent: 'copy_trade',
      message:
        ranked.length === 0
          ? `Wallet discovery scored ${candidatesScored} wallets and none qualified, so the followed wallets were kept.`
          : `Wallet discovery scored ${candidatesScored} wallets: following ${change.followed.length} ` +
            `(${change.added.length} new, ${change.removed.length} dropped).`,
      payload: { ...notes, ranked: notes.ranked.slice(0, cfg.topN) },
    });
    return notes;
  }

  /** Swap the auto-followed wallets for the winners. Manual and paused wallets are never touched. */
  private applyRanking(winners: RankedWallet[]): { followed: string[]; added: string[]; removed: string[] } {
    const current = this.config.get().agents.copy_trade.followedWallets;
    const previous = current.filter((w) => w.source === 'auto' && w.enabled).map((w) => w.address);
    // An empty result is a bad day, not a reason to stop watching everyone.
    if (winners.length === 0) return { followed: previous, added: [], removed: [] };

    const next: FollowedWallet[] = [
      ...current.filter((w) => w.source !== 'auto' || !w.enabled),
      ...winners.map((w, i) => ({
        address: w.address,
        label: `Top ${i + 1} (score ${w.score.toFixed(0)})`,
        enabled: true,
        source: 'auto' as const,
      })),
    ];
    const followed = winners.map((w) => w.address);
    const added = followed.filter((a) => !previous.includes(a));
    const removed = previous.filter((a) => !followed.includes(a));

    if (JSON.stringify(next) !== JSON.stringify(current)) {
      this.config.update(
        { agents: { copy_trade: { followedWallets: next } } },
        DISCOVERY_RUN_NAME,
        `top wallets refreshed: ${added.length} added, ${removed.length} removed`,
      );
    }
    if (removed.length > 0) {
      this.db.update(traders).set({ isFollowed: false }).where(inArray(traders.address, removed)).run();
    }
    return { followed, added, removed };
  }
}
