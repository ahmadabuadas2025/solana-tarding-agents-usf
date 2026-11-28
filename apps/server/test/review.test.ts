import { describe, expect, it } from 'vitest';
import { classifyExit, getAt, patchFor } from '../src/review/review-agent.js';
import { positions, tokens, trades } from '../src/db/schema.js';
import { TEST_NOW, makeTestApp, type TestApp } from './helpers.js';

const HOUR = 3_600_000;
let seq = 0;

/** A closed position: one buy, one sell with the given exit reason and P&L. */
function closedTrade(
  app: TestApp,
  agent: string,
  opts: { entry: number; exit: number; reason: string; token?: string; priceNow?: number; size?: number },
): void {
  seq += 1;
  const token = opts.token ?? `Tok${seq}`.padEnd(44, '1');
  const size = opts.size ?? 100;
  const qty = size / opts.entry;
  const pnl = qty * opts.exit - size;
  const bucket = agent === 'copy_trade' ? 'copy_trading' : agent === 'hidden_gem' ? 'hidden_gems' : agent === 'hot_trade' ? 'hot_trading' : 'low_market_cap';
  const db = app.db.db;
  db.insert(tokens)
    .values({ address: token, symbol: `T${seq}`, marketSnapshot: { priceUsd: opts.priceNow ?? opts.exit } })
    .onConflictDoNothing()
    .run();
  const { id } = db.insert(positions).values({
    bucket, agent, tokenAddress: token, tokenSymbol: `T${seq}`, status: 'closed', quantity: 0,
    avgEntryPriceUsd: opts.entry, costBasisUsd: 0, openedAt: TEST_NOW - 5 * HOUR, closedAt: TEST_NOW - HOUR,
  }).returning({ id: positions.id }).get();
  db.insert(trades).values({
    positionId: id, bucket, agent, mode: 'paper', tokenAddress: token, tokenSymbol: `T${seq}`,
    side: 'buy', quantity: qty, priceUsd: opts.entry, grossUsd: size, executedAt: TEST_NOW - 5 * HOUR,
  }).run();
  db.insert(trades).values({
    positionId: id, bucket, agent, mode: 'paper', tokenAddress: token, tokenSymbol: `T${seq}`,
    side: 'sell', quantity: qty, priceUsd: opts.exit, grossUsd: qty * opts.exit, realizedPnlUsd: pnl,
    reason: opts.reason, executedAt: TEST_NOW - HOUR,
  }).run();
}

describe('review agent', () => {
  it('classifies exit reasons written by the position manager', () => {
    expect(classifyExit('Stop loss hit at $0.1, down 8.2% from entry.')).toBe('stop_loss');
    expect(classifyExit('Safety stop hit at $0.1, down 25.0% from entry.')).toBe('stop_loss');
    expect(classifyExit('Up +60.0%: profit step 1 reached, selling down to 67%')).toBe('take_profit');
    expect(classifyExit('The followed wallet sold 100% of its X, so the copied position was closed too.')).toBe('mirror_exit');
    expect(classifyExit('Trailing stop: down 30.0% from a high of +80.0%')).toBe('trailing_stop');
    expect(classifyExit('Loss of 26.0% passed the 25% per-trade ceiling.')).toBe('max_loss');
  });

  it('builds a patch for a value inside an array without dropping its siblings', () => {
    const cfg = { a: { steps: [{ gain: 50, sell: 33 }, { gain: 100, sell: 33 }] } };
    const patch = patchFor(cfg, ['a', 'steps', 0, 'gain'], 60);
    expect(patch).toEqual({ a: { steps: [{ gain: 60, sell: 33 }, { gain: 100, sell: 33 }] } });
    expect(getAt(cfg, ['a', 'steps', 0, 'gain'])).toBe(50);
  });

  it('finds the biggest win and loss, widens a stop that shakes positions out, and reverts', async () => {
    const app = makeTestApp();
    try {
      // Hidden gem: four stop-outs, three of which recovered above entry afterwards.
      for (const priceNow of [1.2, 1.1, 1.3, 0.5]) {
        closedTrade(app, 'hidden_gem', { entry: 1, exit: 0.8, reason: 'Stop loss hit at $0.8, down 20.0% from entry.', priceNow });
      }
      closedTrade(app, 'hidden_gem', { entry: 1, exit: 1.6, reason: 'Up +60.0%: profit step 1 reached', size: 200 });

      const before = app.config.get().agents.hidden_gem.exits.stopLossPct;
      const report = await app.review.run('manual');

      expect(report.summary.totals.trades).toBe(5);
      expect(report.summary.best?.pnlUsd).toBeCloseTo(120);
      expect(report.summary.worst?.pnlUsd).toBeCloseTo(-20);
      const gem = report.summary.agents.find((a) => a.agent === 'hidden_gem')!;
      expect(gem.stopOuts).toBe(4);
      expect(gem.stopRecovered).toBe(3);

      const change = report.changes.find((c) => c.path.join('.') === 'agents.hidden_gem.exits.stopLossPct');
      expect(change?.status).toBe('applied');
      expect(change!.to).toBeGreaterThan(before);
      expect(app.config.get().agents.hidden_gem.exits.stopLossPct).toBe(change!.to);
      expect(report.explanation).toContain('hidden_gem');

      // Capped below the per-trade loss ceiling (25%), so it cannot be pushed past 24.
      expect(change!.to).toBeLessThan(app.config.get().risk.maxLossPerTradePct);
      const second = await app.review.run('manual');
      expect(second.changes.find((c) => c.path.join('.') === 'agents.hidden_gem.exits.stopLossPct')?.status).not.toBe('applied');

      app.review.revert(report.id);
      expect(app.config.get().agents.hidden_gem.exits.stopLossPct).toBe(before);
    } finally {
      await app.shutdown();
    }
  });

  it('makes a losing strategy pickier and smaller, and never touches the loss limits', async () => {
    const app = makeTestApp();
    try {
      for (let i = 0; i < 5; i++) {
        closedTrade(app, 'hot_trade', { entry: 1, exit: 0.9, reason: 'Stop loss hit at $0.9, down 10.0% from entry.', priceNow: 0.7 });
      }
      const cfg = app.config.get();
      const report = await app.review.run('manual');
      const paths = report.changes.filter((c) => c.status === 'applied').map((c) => c.path.join('.'));
      expect(paths).toContain('agents.hot_trade.minScore');
      expect(paths).toContain('agents.hot_trade.maxTradeUsd');
      expect(app.config.get().agents.hot_trade.minScore).toBe(cfg.agents.hot_trade.minScore + 3);
      expect(app.config.get().risk.maxLossPerTradePct).toBe(cfg.risk.maxLossPerTradePct);
      expect(app.config.get().risk.maxDailyLossPct).toBe(cfg.risk.maxDailyLossPct);
      expect(app.config.get().mode).toBe(cfg.mode);

      // The same settings are left alone while their cool-down runs.
      const second = await app.review.run('manual');
      expect(second.changes.find((c) => c.path.join('.') === 'agents.hot_trade.minScore')?.status).toBe('skipped');
      expect(app.config.get().agents.hot_trade.minScore).toBe(cfg.agents.hot_trade.minScore + 3);
    } finally {
      await app.shutdown();
    }
  });

  it('proposes without applying when auto-apply is off, and explains an empty window', async () => {
    const app = makeTestApp();
    try {
      const empty = await app.review.run('manual');
      expect(empty.changes).toEqual([]);
      expect(empty.explanation).toMatch(/No trades closed/);

      app.config.update({ review: { autoApply: false, lookbackDays: 3 } });
      for (let i = 0; i < 5; i++) {
        closedTrade(app, 'hot_trade', { entry: 1, exit: 0.9, reason: 'Stop loss hit at $0.9, down 10.0% from entry.', priceNow: 0.7 });
      }
      const before = app.config.get().agents.hot_trade.minScore;
      const report = await app.review.run('manual');
      expect(report.lookbackDays).toBe(3);
      expect(report.changes.length).toBeGreaterThan(0);
      expect(report.changes.every((c) => c.status === 'proposed')).toBe(true);
      expect(app.config.get().agents.hot_trade.minScore).toBe(before);
    } finally {
      await app.shutdown();
    }
  });

  it('is due only when the interval has passed and there is something to review', async () => {
    const app = makeTestApp();
    try {
      expect(app.review.isDue()).toBe(false);
      closedTrade(app, 'hot_trade', { entry: 1, exit: 1.1, reason: 'Take profit hit at $1.1, up 10.0% from entry.' });
      expect(app.review.isDue()).toBe(true);
      await app.review.run();
      expect(app.review.isDue()).toBe(false);
      app.fakeClock.advance(25 * HOUR);
      expect(app.review.isDue()).toBe(true);
    } finally {
      await app.shutdown();
    }
  });
});
