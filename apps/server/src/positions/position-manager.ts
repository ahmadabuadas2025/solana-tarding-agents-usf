import { and, eq } from 'drizzle-orm';
import type { ConfigService } from '../config/config-service.js';
import type { Clock } from '../core/clock.js';
import type { LeaderExitPlan, Position } from '../core/types.js';
import type { Db } from '../db/client.js';
import { positions, trades } from '../db/schema.js';
import type { ExecutionService } from '../execution/execution-service.js';
import type { MarketService } from '../market/market-service.js';
import type { DecisionLog } from '../observability/decision-log.js';
import type { PortfolioManager } from '../portfolio/portfolio-manager.js';

/**
 * Position Manager.
 *
 * Marks open positions to market and enforces the exits: stop loss, take
 * profit, trailing stop, the per-trade loss ceiling, and mirrored exits when a
 * followed wallet leaves a copied position.
 *
 * Copied positions follow their own rules (`agents.copy_trade.exits`): the
 * leader's sells drive the exit, in proportion, and the price rules are a
 * wide safety net plus a maximum holding time. The global stop, target and
 * trailing stop are for the momentum agents and do not apply to them. The
 * per-trade loss ceiling applies to everything.
 *
 * Hidden gems have their own plan too (`agents.hidden_gem.exits`): a grace
 * period with no fixed stop, profit taken in steps, a trailing stop on what
 * is left, and a time limit for gems that never move.
 *
 * Exits are never blocked by the risk limits or the kill switch. Being unable
 * to leave is worse than any limit those rules protect.
 */
export interface MarkResult {
  marked: number;
  closed: number;
  marks: Map<string, number>;
}

export class PositionManager {
  constructor(
    private readonly db: Db,
    private readonly config: ConfigService,
    private readonly portfolio: PortfolioManager,
    private readonly market: MarketService,
    private readonly execution: ExecutionService,
    private readonly log: DecisionLog,
    private readonly clock: Clock,
  ) {}

  /**
   * Runs are serialised. Both the mark-to-market job and the copy-trade job
   * (right after it sees a leader sell) call this, and two overlapping runs
   * could otherwise sell the same position twice.
   */
  private running: Promise<unknown> = Promise.resolve();

  /**
   * `leaderExits` may be a function so the plan is computed inside the lock,
   * against positions as they are now rather than before a run that was
   * queued ahead of this one.
   */
  async markAndManage(leaderExits: LeaderExitPlan | (() => LeaderExitPlan) = new Map()): Promise<MarkResult> {
    const run = this.running.then(() =>
      this.markAndManageNow(typeof leaderExits === 'function' ? leaderExits() : leaderExits),
    );
    this.running = run.catch(() => undefined);
    return run;
  }

  private async markAndManageNow(leaderExits: LeaderExitPlan): Promise<MarkResult> {
    const open = this.portfolio.openPositions();
    if (open.length === 0) return { marked: 0, closed: 0, marks: new Map() };

    const addresses = [...new Set(open.map((p) => p.tokenAddress))];
    const snapshots = await this.market.refresh(addresses);
    const marks = new Map<string, number>();
    let closed = 0;

    for (const position of open) {
      const snapshot = snapshots.get(position.tokenAddress);
      const price = snapshot?.priceUsd ?? position.lastMarkPriceUsd ?? 0;
      if (price <= 0) {
        // A position we cannot price is a position we cannot manage. Say so
        // rather than silently leaving the stop unenforced.
        this.log.record({
          level: 'warn',
          category: 'portfolio',
          agent: position.agent,
          tokenAddress: position.tokenAddress,
          message: `No price for ${position.tokenSymbol}, so its stop and target could not be checked this cycle.`,
        });
        continue;
      }
      marks.set(position.tokenAddress, price);

      const highWater = this.updateMark(position, price);
      const exit = this.exitFor(position, price, highWater, leaderExits);
      if (!exit) continue;

      let fraction = exit.fraction ?? 1;
      // Leaving a sliver behind is pointless and costs another fee later.
      const remainingUsd = position.quantity * (1 - fraction) * price;
      if (fraction < 1 && remainingUsd < this.config.get().risk.minPositionUsd) fraction = 1;

      const { result } = await this.execution.closePosition(position, price, exit.reason, fraction);
      if (result.ok && result.confirmed && fraction >= 1) closed += 1;
    }

    return { marked: marks.size, closed, marks };
  }

  /** Store the latest mark and raise the high water mark. */
  private updateMark(position: Position, price: number): number {
    const row = this.db.select().from(positions).where(eq(positions.id, position.id)).get();
    const highWater = Math.max(row?.highWaterPriceUsd ?? 0, price);
    this.db
      .update(positions)
      .set({ lastMarkPriceUsd: price, highWaterPriceUsd: highWater })
      .where(eq(positions.id, position.id))
      .run();
    return highWater;
  }

  /** Which exit rule fires, if any. Pure enough to test directly. */
  exitFor(
    position: Position,
    price: number,
    highWaterPriceUsd: number,
    leaderExits: LeaderExitPlan,
  ): { reason: string; rule: string; fraction?: number } | null {
    const cfg = this.config.get();
    const risk = cfg.risk;
    const copy = position.agent === 'copy_trade' ? cfg.agents.copy_trade : null;
    if (position.agent === 'hidden_gem') return this.gemExit(position, price, highWaterPriceUsd);
    const entry = position.avgEntryPriceUsd;
    const pnlPct = entry > 0 ? ((price - entry) / entry) * 100 : 0;

    // Copied positions read their stop and target from the live copy-trade
    // settings, so a change in the console applies to positions already open.
    let stopLossUsd = position.stopLossUsd;
    let takeProfitUsd = position.takeProfitUsd;
    if (copy) {
      stopLossUsd = copy.exits.stopLossPct > 0 && entry > 0 ? entry * (1 - copy.exits.stopLossPct / 100) : null;
      takeProfitUsd = copy.exits.takeProfitPct > 0 && entry > 0 ? entry * (1 + copy.exits.takeProfitPct / 100) : null;
    }

    if (stopLossUsd != null && price <= stopLossUsd) {
      return {
        rule: 'stop_loss',
        reason: `${copy ? 'Safety stop' : 'Stop loss'} hit at $${price.toPrecision(4)}, down ${Math.abs(pnlPct).toFixed(1)}% from entry.`,
      };
    }

    if (takeProfitUsd != null && price >= takeProfitUsd) {
      return {
        rule: 'take_profit',
        reason: `Take profit hit at $${price.toPrecision(4)}, up ${pnlPct.toFixed(1)}% from entry.`,
      };
    }

    // A hard ceiling on how much one trade may lose, independent of where the
    // stop was originally placed.
    if (pnlPct <= -risk.maxLossPerTradePct) {
      return {
        rule: 'max_loss',
        reason: `Loss of ${Math.abs(pnlPct).toFixed(1)}% passed the ${risk.maxLossPerTradePct}% per-trade ceiling.`,
      };
    }

    if (!copy && risk.trailingStopPct > 0 && highWaterPriceUsd > 0) {
      const dropPct = ((highWaterPriceUsd - price) / highWaterPriceUsd) * 100;
      // Only trail once the position has actually been in profit; otherwise
      // the trailing stop just duplicates the fixed stop at a worse price.
      if (highWaterPriceUsd > entry && dropPct >= risk.trailingStopPct) {
        return {
          rule: 'trailing_stop',
          reason: `Trailing stop hit: down ${dropPct.toFixed(1)}% from a high of $${highWaterPriceUsd.toPrecision(4)}.`,
        };
      }
    }

    if (copy) {
      const mirrored = copy.mirrorExits ? leaderExits.get(position.id) : undefined;
      if (mirrored && mirrored.fraction > 0) {
        return { rule: 'mirror_exit', reason: mirrored.reason, fraction: Math.min(1, mirrored.fraction) };
      }

      const heldHours = (this.clock.now() - position.openedAt) / 3_600_000;
      if (copy.exits.maxHoldHours > 0 && heldHours >= copy.exits.maxHoldHours) {
        return {
          rule: 'max_hold',
          reason:
            `Held for ${heldHours.toFixed(0)}h without the followed wallet selling, past the ` +
            `${copy.exits.maxHoldHours}h limit, so it was closed at ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%.`,
        };
      }
    }

    return null;
  }

  /**
   * The hidden-gem exit plan. Stateless: how much has already been sold is
   * read from the position's own trades, so a profit step fires once and a
   * restart never repeats it.
   */
  gemExit(
    position: Position,
    price: number,
    highWaterPriceUsd: number,
  ): { reason: string; rule: string; fraction?: number } | null {
    const cfg = this.config.get();
    const exits = cfg.agents.hidden_gem.exits;
    const entry = position.avgEntryPriceUsd;
    if (entry <= 0 || position.quantity <= 0) return null;
    const gainPct = ((price - entry) / entry) * 100;
    const highPct = highWaterPriceUsd > 0 ? ((highWaterPriceUsd - entry) / entry) * 100 : gainPct;
    const heldHours = (this.clock.now() - position.openedAt) / 3_600_000;
    const bought = this.boughtQuantity(position.id) || position.quantity;
    const soldPct = Math.max(0, (1 - position.quantity / bought) * 100);
    const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;

    // The hard ceiling always applies, grace period or not.
    if (gainPct <= -cfg.risk.maxLossPerTradePct) {
      return {
        rule: 'max_loss',
        reason: `Loss of ${Math.abs(gainPct).toFixed(1)}% passed the ${cfg.risk.maxLossPerTradePct}% per-trade ceiling.`,
      };
    }

    const inGrace = exits.graceHours > 0 && heldHours < exits.graceHours;
    if (!inGrace && exits.stopLossPct > 0 && gainPct <= -exits.stopLossPct) {
      return {
        rule: 'stop_loss',
        reason: `Stop loss hit at ${fmt(gainPct)} after the ${exits.graceHours}h grace period.`,
      };
    }

    // Profit steps, cumulative and measured against the original size.
    let target = 0;
    let stepsHit = 0;
    for (const step of [...exits.takeProfitSteps].sort((a, b) => a.gainPct - b.gainPct)) {
      if (gainPct < step.gainPct) break;
      target += step.sellPct;
      stepsHit += 1;
    }
    target = Math.min(100, target);
    if (target - soldPct >= 0.5) {
      const fraction = Math.min(1, ((target - soldPct) / 100) * (bought / position.quantity));
      return {
        rule: 'take_profit_step',
        reason:
          `Up ${fmt(gainPct)}: profit step ${stepsHit} reached, selling down to ` +
          `${Math.max(0, 100 - target).toFixed(0)}% of the original position and letting the rest run.`,
        fraction,
      };
    }

    const tookProfit = soldPct >= 0.5;
    if (exits.breakEvenAfterFirstStep && tookProfit && price <= entry) {
      return {
        rule: 'break_even',
        reason: 'Fell back to the entry price after profit was taken, so the rest was closed at break-even.',
      };
    }

    if (exits.trailingStopPct > 0 && highWaterPriceUsd > 0 && highPct >= exits.trailingActivatePct) {
      const dropPct = ((highWaterPriceUsd - price) / highWaterPriceUsd) * 100;
      if (dropPct >= exits.trailingStopPct) {
        return {
          rule: 'trailing_stop',
          reason:
            `Trailing stop: down ${dropPct.toFixed(1)}% from a high of ${fmt(highPct)}, ` +
            `closed at ${fmt(gainPct)}.`,
        };
      }
    }

    if (exits.staleAfterHours > 0 && heldHours >= exits.staleAfterHours && !tookProfit && gainPct < exits.staleMinGainPct) {
      return {
        rule: 'stale',
        reason:
          `Held ${heldHours.toFixed(0)}h at ${fmt(gainPct)}, short of the ${exits.staleMinGainPct}% a gem ` +
          `should show by now, so the cash was freed for the next one.`,
      };
    }

    return null;
  }

  private boughtQuantity(positionId: number): number {
    return this.db
      .select({ quantity: trades.quantity })
      .from(trades)
      .where(and(eq(trades.positionId, positionId), eq(trades.side, 'buy')))
      .all()
      .reduce((sum, r) => sum + r.quantity, 0);
  }

  /** Close everything. Backs the emergency control in the dashboard. */
  async closeAll(reason: string): Promise<number> {
    const open = this.portfolio.openPositions();
    if (open.length === 0) return 0;
    const snapshots = await this.market.refresh([...new Set(open.map((p) => p.tokenAddress))]);
    let closed = 0;
    for (const position of open) {
      const price = snapshots.get(position.tokenAddress)?.priceUsd ?? 0;
      if (price <= 0) continue;
      const { result } = await this.execution.closePosition(position, price, reason);
      if (result.ok && result.confirmed) closed += 1;
    }
    return closed;
  }
}
