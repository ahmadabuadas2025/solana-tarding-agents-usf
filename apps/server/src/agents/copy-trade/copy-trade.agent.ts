import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AgentId, LeaderExitPlan, TraderScore, WalletTrade } from '../../core/types.js';
import type { Db } from '../../db/client.js';
import {
  positions,
  signals as signalsTable,
  traderScores,
  traderTrades,
  traders,
  trades as tradesTable,
} from '../../db/schema.js';
import type { BlockchainProvider } from '../../providers/interfaces.js';
import type { MarketService } from '../../market/market-service.js';
import type { TokenRepository } from '../../market/token-repository.js';
import type { ScoringEngine } from '../../scoring/scoring-engine.js';
import type { SecurityAgent } from '../../security/security-agent.js';
import type { SocialAgent } from '../social.agent.js';
import { BaseAgent, type AgentDeps, type AgentRunResult } from '../base-agent.js';
import { scoreTrader } from './trader-scoring.js';
import type { SmartMoneyIndex } from './smart-money-index.js';

/**
 * Copy Trade Agent.
 *
 * Watches a list of wallets, rates them on their own record, and turns their
 * new trades into signals. It never copies blindly: every candidate passes
 *
 *     trader score + token score + security + risk manager
 *
 * and any one of them can stop it.
 */
export class CopyTradeAgent extends BaseAgent {
  readonly id: AgentId = 'copy_trade';

  /** Newest signature seen per wallet, so an idle wallet costs one cheap check. */
  private readonly lastSignature = new Map<string, string | null>();
  /** Wallets to read once more because their newest transaction was not parsed yet. */
  private readonly recheck = new Set<string>();
  private readonly scores = new Map<string, TraderScore>();

  constructor(
    deps: AgentDeps,
    private readonly db: Db,
    private readonly blockchain: BlockchainProvider,
    private readonly market: MarketService,
    private readonly repo: TokenRepository,
    private readonly scoring: ScoringEngine,
    private readonly security: SecurityAgent,
    private readonly social: SocialAgent,
    private readonly smartMoney: SmartMoneyIndex,
  ) {
    super(deps);
  }

  isEnabled(): boolean {
    return this.deps.config.get().agents.copy_trade.enabled;
  }

  intervalMs(): number {
    return this.deps.config.get().agents.copy_trade.intervalSec * 1_000;
  }

  protected async scan(): Promise<AgentRunResult> {
    const cfg = this.deps.config.get().agents.copy_trade;
    const now = this.deps.clock.now();
    const wallets = cfg.followedWallets.filter((w) => w.enabled);
    const followed = new Set(wallets.map((w) => w.address));
    // A leader dropped from the list may still hold what we copied from it, so
    // it keeps being watched until those positions are closed.
    const exitOnly = this.openPositionLeaders().filter((w) => !followed.has(w));

    if (wallets.length === 0 && exitOnly.length === 0) {
      return {
        agent: this.id,
        tokensScanned: 0,
        signals: [],
        rejected: 0,
        avgScore: null,
        notes: { reason: 'no wallets are being followed' },
      };
    }

    if (!this.blockchain.isConfigured()) {
      this.deps.log.record({
        level: 'warn',
        category: 'signal',
        agent: this.id,
        message: 'Copy trading is on but no blockchain provider is configured, so no wallets can be read.',
      });
      return { agent: this.id, tokensScanned: 0, signals: [], rejected: 0, avgScore: null };
    }

    // 1. Pull new activity and remember it. The stored history is what every
    // later scoring pass runs on.
    const since = now - 14 * 24 * 60 * 60 * 1000;
    const freshTrades: WalletTrade[] = [];
    for (const wallet of wallets) this.ensureTraderRow(wallet.address, wallet.label);
    for (const address of [...followed, ...exitOnly]) {
      freshTrades.push(...this.storeTrades(await this.pollWallet(address, since)));
    }

    // 2. Re-rate only wallets whose record changed, so polling every minute
    // does not add a score row every minute.
    const changed = new Set(freshTrades.map((t) => t.wallet));
    let rescored = false;
    for (const wallet of wallets) {
      if (this.scores.has(wallet.address) && !changed.has(wallet.address)) continue;
      const score = scoreTrader(wallet.address, this.loadTrades(wallet.address), {
        now,
        minClosedTrades: cfg.autoDiscovery.minClosedTrades,
      });
      this.scores.set(wallet.address, score);
      this.storeTraderScore(score);
      rescored = true;
    }
    const scoresByWallet = new Map(
      wallets.flatMap((w) => {
        const score = this.scores.get(w.address);
        return score ? [[w.address, score] as const] : [];
      }),
    );

    // Feed the rated set back into the shared index so every other agent
    // benefits from knowing which wallets are worth watching.
    if (rescored) {
      this.smartMoney.setRatedWallets(
        [...scoresByWallet.values()].filter((s) => s.overall >= cfg.minTraderScore).map((s) => s.wallet),
      );
      this.smartMoney.rebuild(now - 30 * 24 * 60 * 60 * 1000);
    }

    // 3. Turn qualifying new trades into signals.
    const signals = [];
    let rejected = 0;
    const scored: number[] = [];
    const seen = new Set<string>();

    for (const trade of freshTrades.sort((a, b) => b.timestamp - a.timestamp)) {
      // Only follow entries. Exits are handled by mirrorExits below, which
      // closes positions rather than opening them.
      if (trade.side !== 'buy' || !followed.has(trade.wallet)) continue;
      const candidate = { address: trade.tokenAddress, symbol: '' };
      if (now - trade.timestamp > cfg.maxTradeAgeSec * 1_000) {
        rejected += 1;
        this.logRejection(candidate, `the leader's trade is older than ${cfg.maxTradeAgeSec}s`);
        continue;
      }
      if (trade.amountUsd < cfg.minTradeUsdToCopy) {
        rejected += 1;
        this.logRejection(
          candidate,
          `leader only traded $${trade.amountUsd.toFixed(2)}, below the $${cfg.minTradeUsdToCopy} floor to copy`,
        );
        continue;
      }
      // One signal per token per run, however many leaders piled in.
      if (seen.has(trade.tokenAddress)) continue;

      const traderScore = scoresByWallet.get(trade.wallet);
      if (!traderScore || traderScore.overall < cfg.minTraderScore) {
        rejected += 1;
        this.logRejection(
          candidate,
          `leader wallet ${shorten(trade.wallet)} scores ${(traderScore?.overall ?? 0).toFixed(0)}, ` +
            `below the ${cfg.minTraderScore} floor`,
        );
        continue;
      }

      const token = await this.market.getOne(trade.tokenAddress);
      if (!token || token.priceUsd <= 0) {
        rejected += 1;
        this.logRejection(candidate, 'no usable market price for this token');
        continue;
      }

      const security = await this.security.assess(token.address, token);
      if (security.verdict === 'reject') {
        rejected += 1;
        this.logRejection(token, security.flags[0]?.message ?? 'failed security checks', {
          securityScore: security.score,
        });
        continue;
      }

      const social = await this.social.getSnapshot(token.address, token.symbol, token.name);
      const smart = this.smartMoney.countsFor(token.address, now - 7 * 24 * 60 * 60 * 1000);
      const score = this.scoring.score(
        token.address,
        cfg.weights,
        {
          market: token,
          onChain: null,
          social,
          security,
          trader: traderScore,
          history: this.repo.getHistory(token.address),
          smartMoneyBuys: smart.buys,
          smartMoneySells: smart.sells,
          now,
        },
        this.id,
      );
      scored.push(score.overall);

      if (score.overall < cfg.minScore) {
        rejected += 1;
        this.logRejection(token, `score ${score.overall.toFixed(0)} is below the ${cfg.minScore} floor`);
        continue;
      }
      const confidence = this.confidenceFrom(score, cfg.minScore);
      if (confidence < cfg.minConfidence) {
        rejected += 1;
        this.logRejection(
          token,
          `confidence ${confidence.toFixed(2)} is below the ${cfg.minConfidence} floor`,
          { score: score.overall },
        );
        continue;
      }

      seen.add(trade.tokenAddress);
      const risk = this.deps.config.get().risk;
      // Size in proportion to the leader's own conviction, then cap it.
      const proportional = trade.amountUsd * cfg.copyRatio;
      const requested = Math.min(cfg.maxTradeUsd, Math.max(risk.minPositionUsd, proportional));

      signals.push(
        this.buildSignal({
          market: token,
          score,
          action: 'BUY',
          confidence,
          requestedSizeUsd: requested,
          reason:
            `Followed wallet ${shorten(trade.wallet)} bought $${Math.round(trade.amountUsd).toLocaleString()} of ` +
            `${token.symbol || shorten(token.address)}. ${traderScore.reason} Token scored ${score.overall.toFixed(0)}/100 ` +
            `with security ${security.score.toFixed(0)}/100.`,
          riskFlags: [...traderScore.flags, ...security.flags.filter((f) => f.severity !== 'info')],
          // Copied positions exit on the leader's sells; these are only the
          // wide safety net. The global risk stop and target do not apply.
          stopLossPct: cfg.exits.stopLossPct,
          takeProfitPct: cfg.exits.takeProfitPct,
          metadata: {
            leaderWallet: trade.wallet,
            leaderTradeUsd: trade.amountUsd,
            leaderSignature: trade.signature,
            traderScore: traderScore.overall,
            securityScore: security.score,
          },
        }),
      );
    }

    return {
      agent: this.id,
      tokensScanned: freshTrades.length,
      signals,
      rejected,
      avgScore: scored.length > 0 ? scored.reduce((a, b) => a + b, 0) / scored.length : null,
      notes: {
        wallets: wallets.length,
        exitOnlyWallets: exitOnly.length,
        traderScores: Object.fromEntries([...scoresByWallet].map(([w, s]) => [shorten(w), s.overall])),
      },
    };
  }

  /**
   * What each open copied position owes the market because its leader sold.
   *
   * Stateless and idempotent: it compares the share the leader has sold since
   * our entry with the share we have already sold, and asks only for the
   * difference. Running it twice, or after a restart, never sells twice.
   *
   * Scoped to the position's own leader and to sells after it was opened:
   * otherwise any tracked wallet selling a token, or the leader's sale from
   * before a re-entry, would close a position that had nothing to do with it.
   */
  leaderExitPlan(): LeaderExitPlan {
    const cfg = this.deps.config.get().agents.copy_trade;
    const plan: LeaderExitPlan = new Map();
    if (!cfg.mirrorExits) return plan;
    const open = this.db
      .select()
      .from(positions)
      .where(and(eq(positions.agent, this.id), eq(positions.status, 'open')))
      .all();
    for (const position of open) {
      if (position.quantity <= 0) continue;
      const recorded = this.leadersOf([position.id]);
      // Positions from before leaders were recorded fall back to the current list.
      const leaders = recorded.length > 0 ? recorded : cfg.followedWallets.map((w) => w.address);
      if (leaders.length === 0) continue;
      const rows = this.db
        .select()
        .from(traderTrades)
        .where(and(eq(traderTrades.tokenAddress, position.tokenAddress), inArray(traderTrades.wallet, leaders)))
        .all();
      const leaderSold = Math.max(
        ...leaders.map((leader) => leaderSellFraction(rows.filter((r) => r.wallet === leader), position.openedAt)),
      );
      if (leaderSold <= 0) continue;

      const symbol = position.tokenSymbol || shorten(position.tokenAddress);
      const leaderPct = Math.round(leaderSold * 100);

      if (!cfg.exits.mirrorPartialSells || leaderSold >= FULL_EXIT) {
        if (leaderSold >= (cfg.exits.mirrorPartialSells ? FULL_EXIT : 0.5)) {
          plan.set(position.id, {
            fraction: 1,
            reason: `The followed wallet sold ${leaderPct}% of its ${symbol}, so the copied position was closed too.`,
          });
        }
        continue;
      }

      const bought = this.boughtQuantity(position.id);
      const weSold = bought > 0 ? Math.max(0, 1 - position.quantity / bought) : 0;
      const owed = leaderSold - weSold;
      if (owed * 100 < cfg.exits.minLeaderSellPct) continue;
      const fraction = Math.min(1, bought > 0 ? (owed * bought) / position.quantity : 1);
      plan.set(position.id, {
        fraction,
        reason:
          `The followed wallet has sold ${leaderPct}% of its ${symbol} since we copied it, ` +
          `so the copied position was cut by the same share.`,
      });
    }
    return plan;
  }

  /** Total quantity ever bought into a position, the base a partial exit is measured against. */
  private boughtQuantity(positionId: number): number {
    return this.db
      .select({ quantity: tradesTable.quantity })
      .from(tradesTable)
      .where(and(eq(tradesTable.positionId, positionId), eq(tradesTable.side, 'buy')))
      .all()
      .reduce((sum, r) => sum + r.quantity, 0);
  }

  private openPositionLeaders(): string[] {
    const ids = this.db
      .select({ id: positions.id })
      .from(positions)
      .where(and(eq(positions.agent, this.id), eq(positions.status, 'open')))
      .all()
      .map((p) => p.id);
    return ids.length > 0 ? this.leadersOf(ids) : [];
  }

  /** The wallets whose trades opened these positions, read back from their signals. */
  private leadersOf(positionIds: number[]): string[] {
    const rows = this.db
      .select({ metadata: signalsTable.metadata })
      .from(tradesTable)
      .innerJoin(signalsTable, eq(tradesTable.signalId, signalsTable.id))
      .where(and(inArray(tradesTable.positionId, positionIds), eq(tradesTable.side, 'buy')))
      .all();
    const leaders = rows
      .map((r) => r.metadata.leaderWallet)
      .filter((w): w is string => typeof w === 'string');
    return [...new Set(leaders)];
  }

  /**
   * A wallet's trades, but only when something new happened.
   *
   * The signature check costs 1 Helius credit and the history read costs 100,
   * which is what makes polling every minute affordable. The signature is only
   * remembered after a successful read, so a failed read is retried next cycle.
   */
  private async pollWallet(address: string, since: number): Promise<WalletTrade[]> {
    const latest = await this.blockchain.getLatestSignature(address).catch(() => undefined);
    const changed = latest !== this.lastSignature.get(address);
    if (latest !== undefined && !changed && !this.recheck.has(address)) return [];
    try {
      const observed = await this.blockchain.getWalletTrades(address, since, 100);
      if (latest !== undefined) {
        this.lastSignature.set(address, latest);
        // The parsed feed can lag the chain by a few seconds, so if the newest
        // transaction is not in it yet, look once more on the next cycle.
        if (changed && latest !== null && observed[0]?.signature !== latest) this.recheck.add(address);
        else this.recheck.delete(address);
      }
      return observed;
    } catch (err) {
      this.deps.log.record({
        level: 'warn',
        category: 'signal',
        agent: this.id,
        message: `Could not read wallet ${shorten(address)}: ${err instanceof Error ? err.message : String(err)}`,
      });
      return [];
    }
  }

  private ensureTraderRow(address: string, label: string): void {
    this.db
      .insert(traders)
      .values({ address, label, isFollowed: true, firstSeenAt: this.deps.clock.now() })
      .onConflictDoUpdate({ target: traders.address, set: { label, isFollowed: true } })
      .run();
  }

  /** Insert only the trades we have not already recorded, and return those. */
  private storeTrades(trades: WalletTrade[]): WalletTrade[] {
    const inserted: WalletTrade[] = [];
    for (const trade of trades) {
      const result = this.db
        .insert(traderTrades)
        .values({
          signature: trade.signature,
          wallet: trade.wallet,
          tokenAddress: trade.tokenAddress,
          side: trade.side,
          amountTokens: trade.amountTokens,
          amountUsd: trade.amountUsd,
          priceUsd: trade.priceUsd,
          timestamp: trade.timestamp,
        })
        .onConflictDoNothing()
        .run();
      // changes === 0 means we had already seen it, so it is not new activity.
      if (Number(result.changes ?? 0) > 0) inserted.push(trade);
    }
    if (inserted.length > 0) {
      const latest = Math.max(...inserted.map((t) => t.timestamp));
      const wallet = inserted[0]!.wallet;
      this.db
        .update(traders)
        .set({ lastTradeAt: latest, lastCheckedAt: this.deps.clock.now() })
        .where(eq(traders.address, wallet))
        .run();
    }
    return inserted;
  }

  private loadTrades(wallet: string): WalletTrade[] {
    return this.db
      .select()
      .from(traderTrades)
      .where(eq(traderTrades.wallet, wallet))
      .orderBy(desc(traderTrades.timestamp))
      .limit(500)
      .all()
      .map((r) => ({
        signature: r.signature,
        wallet: r.wallet,
        tokenAddress: r.tokenAddress,
        side: r.side as 'buy' | 'sell',
        amountTokens: r.amountTokens,
        amountUsd: r.amountUsd,
        priceUsd: r.priceUsd,
        timestamp: r.timestamp,
      }));
  }

  private storeTraderScore(score: TraderScore): void {
    this.db
      .insert(traderScores)
      .values({
        wallet: score.wallet,
        overall: score.overall,
        winRate: score.winRate,
        avgReturnPct: score.avgReturnPct,
        maxDrawdownPct: score.maxDrawdownPct,
        consistency: score.consistency,
        tradeCount: score.tradeCount,
        automationLikelihood: score.automationLikelihood,
        flags: score.flags,
        reason: score.reason,
        scoredAt: score.scoredAt,
      })
      .run();
  }
}

/** At or above this share sold, the leader is treated as fully out. */
const FULL_EXIT = 0.95;

/**
 * The share of its position the leader has sold since `openedAt`, 0..1.
 *
 * The base is what the leader held at our entry plus anything it bought
 * after, so adding to a position and then trimming reads as a trim. A sell
 * with no visible buy behind it (history older than we can see) counts as a
 * full exit, since there is nothing to measure it against.
 */
export function leaderSellFraction(
  rows: Array<{ side: string; amountTokens: number; timestamp: number }>,
  openedAt: number,
): number {
  let heldAtEntry = 0;
  let boughtAfter = 0;
  let soldAfter = 0;
  for (const row of rows) {
    if (row.timestamp >= openedAt) {
      if (row.side === 'buy') boughtAfter += row.amountTokens;
      else soldAfter += row.amountTokens;
    } else {
      heldAtEntry += row.side === 'buy' ? row.amountTokens : -row.amountTokens;
    }
  }
  if (soldAfter <= 0) return 0;
  const exposure = Math.max(0, heldAtEntry) + boughtAfter;
  if (exposure <= 0) return 1;
  return Math.min(1, soldAfter / exposure);
}

/** True when the leader has sold at least half of what it held after our entry. */
export function leaderSoldOut(
  rows: Array<{ side: string; amountTokens: number; timestamp: number }>,
  openedAt: number,
): boolean {
  return leaderSellFraction(rows, openedAt) >= 0.5;
}

function shorten(address: string): string {
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}
