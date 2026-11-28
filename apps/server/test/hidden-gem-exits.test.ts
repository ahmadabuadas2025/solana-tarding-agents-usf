import { describe, expect, it } from 'vitest';
import type { Position } from '../src/core/types.js';
import { TEST_NOW, makeMarket, makeOnChain, makeTestApp, type TestApp } from './helpers.js';

const TOKEN = 'GemTok11111111111111111111111111111111111111';
const HOUR = 3_600_000;

function makeApp(): TestApp {
  const token = makeMarket({ address: TOKEN, priceUsd: 1 });
  const app = makeTestApp({ snapshots: [token], onChain: [[TOKEN, makeOnChain({ address: TOKEN })]] });
  app.repo.upsert(token);
  // Tight global limits, as in the real config: the gem plan must ignore them.
  app.config.update({ risk: { stopLossPct: 6, takeProfitPct: 3, trailingStopPct: 0 } });
  return app;
}

async function openGem(app: TestApp): Promise<Position> {
  await app.signals.process({
    id: 'sig_gem', agent: 'hidden_gem', bucket: 'hidden_gems', chain: 'solana',
    tokenAddress: TOKEN, tokenSymbol: 'GEM', action: 'BUY', score: 90,
    confidence: 0.9, entryPriceUsd: 1, targetPriceUsd: null, stopLossUsd: 0.8,
    requestedSizeUsd: 150, reason: 'test', riskFlags: [], metadata: {}, createdAt: TEST_NOW,
  });
  const [position] = app.portfolio.openPositions();
  expect(position).toBeDefined();
  return position!;
}

function at(position: Position, multiple: number): number {
  return position.avgEntryPriceUsd * multiple;
}

describe('hidden gem exits', () => {
  it('rides out an early dip during the grace period, then enforces the stop', async () => {
    const app = makeApp();
    try {
      const p = await openGem(app);
      const pm = app.positionsManager;
      // The Fireball case: down 16% in the first minutes is noise, not an exit.
      expect(pm.exitFor(p, at(p, 0.84), 0, new Map())).toBeNull();
      expect(pm.exitFor(p, at(p, 0.78), 0, new Map())).toBeNull();
      // The hard per-trade ceiling still holds inside the grace period.
      expect(pm.exitFor(p, at(p, 0.7), 0, new Map())?.rule).toBe('max_loss');
      app.fakeClock.advance(7 * HOUR);
      expect(pm.exitFor(p, at(p, 0.78), 0, new Map())?.rule).toBe('stop_loss');
    } finally {
      await app.shutdown();
    }
  });

  it('does not sell at the global 3% take profit', async () => {
    const app = makeApp();
    try {
      const p = await openGem(app);
      expect(app.positionsManager.exitFor(p, at(p, 1.2), at(p, 1.2), new Map())).toBeNull();
    } finally {
      await app.shutdown();
    }
  });

  it('takes profit in steps once each, then trails the rest', async () => {
    const app = makeApp();
    try {
      const p = await openGem(app);
      const original = p.quantity;

      app.marketProvider.setSnapshots([makeMarket({ address: TOKEN, priceUsd: at(p, 1.6) })]);
      await app.positionsManager.markAndManage();
      let [now] = app.portfolio.openPositions();
      expect(now!.quantity).toBeCloseTo(original * 0.67);

      // Same price again: the step already fired, nothing more is sold.
      await app.positionsManager.markAndManage();
      [now] = app.portfolio.openPositions();
      expect(now!.quantity).toBeCloseTo(original * 0.67);

      app.marketProvider.setSnapshots([makeMarket({ address: TOKEN, priceUsd: at(p, 2.2) })]);
      await app.positionsManager.markAndManage();
      [now] = app.portfolio.openPositions();
      expect(now!.quantity).toBeCloseTo(original * 0.34);

      // From a 2.2x high, a 30% drop trips the trailing stop on the runner.
      app.marketProvider.setSnapshots([makeMarket({ address: TOKEN, priceUsd: at(p, 1.5) })]);
      const result = await app.positionsManager.markAndManage();
      expect(result.closed).toBe(1);
      expect(app.portfolio.openPositions()).toHaveLength(0);
    } finally {
      await app.shutdown();
    }
  });

  it('closes the rest at break-even after profit was taken', async () => {
    const app = makeApp();
    try {
      const p = await openGem(app);
      app.marketProvider.setSnapshots([makeMarket({ address: TOKEN, priceUsd: at(p, 1.55) })]);
      await app.positionsManager.markAndManage();
      const [now] = app.portfolio.openPositions();
      expect(app.positionsManager.exitFor(now!, at(p, 0.99), at(p, 1.55), new Map())?.rule).toBe('break_even');
    } finally {
      await app.shutdown();
    }
  });

  it('frees the cash from a gem that has not moved after the stale window', async () => {
    const app = makeApp();
    try {
      const p = await openGem(app);
      expect(app.positionsManager.exitFor(p, at(p, 1.05), 0, new Map())).toBeNull();
      app.fakeClock.advance(73 * HOUR);
      expect(app.positionsManager.exitFor(p, at(p, 1.05), 0, new Map())?.rule).toBe('stale');
      expect(app.positionsManager.exitFor(p, at(p, 1.3), 0, new Map())).toBeNull();
    } finally {
      await app.shutdown();
    }
  });
});
