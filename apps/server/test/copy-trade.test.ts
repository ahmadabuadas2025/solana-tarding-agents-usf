import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaderSoldOut } from '../src/agents/copy-trade/copy-trade.agent.js';
import type { WalletTrade } from '../src/core/types.js';
import { positions, signals, traderTrades, trades } from '../src/db/schema.js';
import { HeliusProvider } from '../src/providers/blockchain/helius.js';
import { NullBlockchainProvider } from '../src/providers/mocks.js';
import { TEST_NOW, makeMarket, makeOnChain, makeTestApp, type TestApp } from './helpers.js';

const TOKEN = 'Tok1111111111111111111111111111111111111111';
const HOUR = 3_600_000;

function wallet(name: string): string {
  return name.padEnd(44, '1');
}

let sequence = 0;
function makeTrade(owner: string, side: 'buy' | 'sell', price: number, at: number, token = 'Other'): WalletTrade {
  sequence += 1;
  return {
    signature: `sig${sequence}`,
    wallet: owner,
    tokenAddress: token,
    side,
    amountTokens: 100,
    amountUsd: 100 * price,
    priceUsd: price,
    timestamp: at,
  };
}

/** Round trips on separate tokens, spaced out so the wallet does not read as a bot. */
function record(owner: string, rounds: number, exitPrice: number): WalletTrade[] {
  return Array.from({ length: rounds }, (_, i) => {
    const entry = TEST_NOW - (i + 2) * 7 * HOUR - i * i * 600_000;
    const token = `Tok${i}`;
    return [makeTrade(owner, 'buy', 1, entry, token), makeTrade(owner, 'sell', exitPrice, entry + 3 * HOUR + i * 900_000, token)];
  }).flat();
}

class FakeChain extends NullBlockchainProvider {
  history = new Map<string, WalletTrade[]>();
  latest = new Map<string, string>();
  historyReads = 0;
  isConfigured(): boolean {
    return true;
  }
  async getLatestSignature(address: string): Promise<string | null> {
    return this.latest.get(address) ?? null;
  }
  async getWalletTrades(address: string): Promise<WalletTrade[]> {
    this.historyReads += 1;
    return [...(this.history.get(address) ?? [])].sort((a, b) => b.timestamp - a.timestamp);
  }
  async getRecentPoolTrades(): Promise<WalletTrade[]> {
    return [...this.history.keys()].map((w) => makeTrade(w, 'buy', 1, TEST_NOW));
  }
}

function setup(chain: FakeChain): TestApp {
  return makeTestApp({
    snapshots: [makeMarket({ symbol: 'GOOD' })],
    onChain: [[TOKEN, makeOnChain()]],
    blockchain: chain,
  });
}

describe('wallet discovery', () => {
  it('follows the most profitable qualifying wallets and refuses the rest', async () => {
    const chain = new FakeChain();
    chain.history.set(wallet('Small'), record(wallet('Small'), 8, 1.2));
    chain.history.set(wallet('Big'), record(wallet('Big'), 8, 1.5));
    chain.history.set(wallet('Loser'), record(wallet('Loser'), 8, 0.7));
    chain.history.set(wallet('Thin'), record(wallet('Thin'), 2, 2));
    const app = setup(chain);
    try {
      app.config.update({ agents: { copy_trade: { autoDiscovery: { topN: 1, minRealizedPnlUsd: 25 } } } });
      const notes = await app.walletDiscovery.run();
      expect(notes.followed).toEqual([wallet('Big')]);
      expect(notes.ranked.map((r) => r.address)).toEqual([wallet('Big'), wallet('Small')]);
      expect(notes.rejections['too few completed trades']).toBe(1);
      expect(app.config.get().agents.copy_trade.followedWallets).toEqual([
        expect.objectContaining({ address: wallet('Big'), source: 'auto', enabled: true }),
      ]);
    } finally {
      await app.shutdown();
    }
  });

  it('replaces auto wallets but leaves manual and paused ones alone', async () => {
    const chain = new FakeChain();
    chain.history.set(wallet('Winner'), record(wallet('Winner'), 8, 1.5));
    const app = setup(chain);
    try {
      app.config.update({
        agents: {
          copy_trade: {
            followedWallets: [
              { address: wallet('Mine'), label: 'mine', enabled: true, source: 'manual' },
              { address: wallet('Stale'), label: '', enabled: true, source: 'auto' },
              { address: wallet('Paused'), label: '', enabled: false, source: 'auto' },
            ],
          },
        },
      });
      const notes = await app.walletDiscovery.run();
      expect(notes.added).toEqual([wallet('Winner')]);
      expect(notes.removed).toEqual([wallet('Stale')]);
      expect(app.config.get().agents.copy_trade.followedWallets.map((w) => w.address)).toEqual([
        wallet('Mine'), wallet('Paused'), wallet('Winner'),
      ]);
    } finally {
      await app.shutdown();
    }
  });

  it('keeps the current wallets when nothing qualifies', async () => {
    const chain = new FakeChain();
    chain.history.set(wallet('Loser'), record(wallet('Loser'), 8, 0.7));
    const app = setup(chain);
    try {
      app.config.update({
        agents: { copy_trade: { followedWallets: [{ address: wallet('Old'), label: '', enabled: true, source: 'auto' }] } },
      });
      await app.walletDiscovery.run();
      expect(app.config.get().agents.copy_trade.followedWallets.map((w) => w.address)).toEqual([wallet('Old')]);
    } finally {
      await app.shutdown();
    }
  });

  it('is due once a day and survives a failed run', async () => {
    const chain = new FakeChain();
    chain.history.set(wallet('Winner'), record(wallet('Winner'), 8, 1.5));
    const app = setup(chain);
    try {
      expect(app.walletDiscovery.isDue()).toBe(true);
      await app.walletDiscovery.run();
      expect(app.walletDiscovery.isDue()).toBe(false);
      app.fakeClock.advance(23 * HOUR);
      expect(app.walletDiscovery.isDue()).toBe(false);
      app.fakeClock.advance(HOUR);
      expect(app.walletDiscovery.isDue()).toBe(true);

      chain.getRecentPoolTrades = async () => {
        throw new Error('provider down');
      };
      await expect(app.walletDiscovery.run()).rejects.toThrow('provider down');
      // A failure does not count as the day's run, so the hourly check retries it.
      expect(app.walletDiscovery.isDue()).toBe(true);
      expect(app.walletDiscovery.status().lastError).toContain('provider down');
    } finally {
      await app.shutdown();
    }
  });
});

describe('copy trade monitoring', () => {
  const leader = wallet('Leader');

  function follow(app: TestApp): void {
    app.config.update({
      agents: {
        copy_trade: {
          enabled: true,
          minScore: 1,
          minConfidence: 0,
          followedWallets: [{ address: leader, label: '', enabled: true, source: 'auto' }],
        },
      },
    });
  }

  it('copies a new buy and skips the history read while the wallet is idle', async () => {
    const chain = new FakeChain();
    const buy = makeTrade(leader, 'buy', 1, TEST_NOW - 60_000, TOKEN);
    chain.history.set(leader, [...record(leader, 8, 1.5), buy]);
    chain.latest.set(leader, buy.signature);
    const app = setup(chain);
    try {
      follow(app);
      const agent = app.agents.get('copy_trade')!;
      const first = await agent.run();
      expect(first.signals.map((s) => s.tokenAddress)).toEqual([TOKEN]);
      expect(chain.historyReads).toBe(1);

      const second = await agent.run();
      expect(second.signals).toEqual([]);
      expect(chain.historyReads).toBe(1);
    } finally {
      await app.shutdown();
    }
  });

  it('refuses a buy older than the copy window', async () => {
    const chain = new FakeChain();
    const buy = makeTrade(leader, 'buy', 1, TEST_NOW - HOUR, TOKEN);
    chain.history.set(leader, [...record(leader, 8, 1.5), buy]);
    chain.latest.set(leader, buy.signature);
    const app = setup(chain);
    try {
      follow(app);
      const result = await app.agents.get('copy_trade')!.run();
      expect(result.signals).toEqual([]);
    } finally {
      await app.shutdown();
    }
  });

  function openPosition(app: TestApp, leaderWallet: string): void {
    const db = app.db.db;
    db.insert(signals).values({
      id: 'sig1', agent: 'copy_trade', bucket: 'copy_trading', tokenAddress: TOKEN, action: 'BUY',
      score: 80, confidence: 1, riskFlags: [], metadata: { leaderWallet },
    }).run();
    const { id } = db.insert(positions).values({
      bucket: 'copy_trading', agent: 'copy_trade', tokenAddress: TOKEN, status: 'open', quantity: 1, openedAt: TEST_NOW,
    }).returning({ id: positions.id }).get();
    db.insert(trades).values({
      signalId: 'sig1', positionId: id, bucket: 'copy_trading', agent: 'copy_trade', mode: 'paper',
      tokenAddress: TOKEN, side: 'buy', quantity: 1, priceUsd: 1, grossUsd: 1,
    }).run();
  }

  function storeTrade(app: TestApp, trade: WalletTrade): void {
    app.db.db.insert(traderTrades).values(trade).run();
  }

  it('mirrors an exit only when the position\'s own leader sells after entry', async () => {
    const app = setup(new FakeChain());
    try {
      openPosition(app, leader);
      storeTrade(app, makeTrade(leader, 'buy', 1, TEST_NOW - HOUR, TOKEN));
      storeTrade(app, makeTrade(leader, 'sell', 1, TEST_NOW - HOUR / 2, TOKEN));
      storeTrade(app, makeTrade(leader, 'buy', 1, TEST_NOW - 60_000, TOKEN));
      storeTrade(app, makeTrade(wallet('Stranger'), 'sell', 1, TEST_NOW + 60_000, TOKEN));
      expect(app.copyTrade.recentLeaderExits().has(TOKEN)).toBe(false);

      storeTrade(app, makeTrade(leader, 'sell', 1, TEST_NOW + 60_000, TOKEN));
      expect(app.copyTrade.recentLeaderExits().has(TOKEN)).toBe(true);
    } finally {
      await app.shutdown();
    }
  });

  it('keeps watching a dropped leader until its copied position closes', async () => {
    const chain = new FakeChain();
    const sell = makeTrade(leader, 'sell', 2, TEST_NOW + 60_000, TOKEN);
    chain.history.set(leader, [sell]);
    chain.latest.set(leader, sell.signature);
    const app = setup(chain);
    try {
      openPosition(app, leader);
      storeTrade(app, makeTrade(leader, 'buy', 1, TEST_NOW - HOUR, TOKEN));
      const result = await app.agents.get('copy_trade')!.run();
      expect(result.notes?.exitOnlyWallets).toBe(1);
      expect(app.copyTrade.recentLeaderExits().has(TOKEN)).toBe(true);
    } finally {
      await app.shutdown();
    }
  });
});

describe('leaderSoldOut', () => {
  const buy = { side: 'buy', amountTokens: 100, timestamp: 100 };
  it('ignores a small trim', () => {
    expect(leaderSoldOut([buy, { side: 'sell', amountTokens: 10, timestamp: 300 }], 200)).toBe(false);
  });
  it('treats selling half or more as an exit', () => {
    expect(leaderSoldOut([buy, { side: 'sell', amountTokens: 60, timestamp: 300 }], 200)).toBe(true);
  });
  it('ignores sells from before the position opened', () => {
    expect(leaderSoldOut([buy, { side: 'sell', amountTokens: 100, timestamp: 150 }], 200)).toBe(false);
  });
});

describe('helius swap parsing', () => {
  const owner = wallet('Owner');
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const now = Math.floor(TEST_NOW / 1000);

  afterEach(() => vi.unstubAllGlobals());

  async function parse(tx: Record<string, unknown>): Promise<WalletTrade[]> {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify([{ signature: 's', timestamp: now, ...tx }])));
    const helius = new HeliusProvider('key', 'http://rpc', undefined, async () => 100);
    return helius.getWalletTrades(owner, 0, 10);
  }

  it('values a stablecoin swap at the stablecoin amount, not the network fee', async () => {
    const [trade] = await parse({
      tokenTransfers: [
        { mint: USDC, fromUserAccount: owner, toUserAccount: 'pool', tokenAmount: 250 },
        { mint: TOKEN, fromUserAccount: 'pool', toUserAccount: owner, tokenAmount: 1000 },
      ],
      accountData: [{ account: owner, nativeBalanceChange: -5000 }],
    });
    expect(trade).toMatchObject({ side: 'buy', tokenAddress: TOKEN, amountUsd: 250, priceUsd: 0.25 });
  });

  it('skips a token-for-token swap, which has no price to read', async () => {
    const result = await parse({
      tokenTransfers: [
        { mint: 'MintA', fromUserAccount: owner, toUserAccount: 'pool', tokenAmount: 5 },
        { mint: 'MintB', fromUserAccount: 'pool', toUserAccount: owner, tokenAmount: 9 },
      ],
      accountData: [{ account: owner, nativeBalanceChange: -5000 }],
    });
    expect(result).toEqual([]);
  });

  it('never treats buying a stablecoin as a trade to copy', async () => {
    const result = await parse({
      events: {
        swap: {
          nativeInput: { amount: '1000000000' },
          tokenOutputs: [{ mint: USDC, rawTokenAmount: { tokenAmount: '100000000', decimals: 6 } }],
        },
      },
    });
    expect(result).toEqual([]);
  });

  it('reads a pump.fun sell from the balance change', async () => {
    const [trade] = await parse({
      tokenTransfers: [{ mint: TOKEN, fromUserAccount: owner, toUserAccount: 'curve', tokenAmount: 10 }],
      accountData: [{ account: owner, nativeBalanceChange: 500_000_000 }],
    });
    expect(trade).toMatchObject({ side: 'sell', amountUsd: 50 });
  });

  it('raises an outage instead of reporting an empty history', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 401 }));
    const helius = new HeliusProvider('key', 'http://rpc', undefined, async () => 100);
    await expect(helius.getWalletTrades(owner, 0, 10)).rejects.toThrow('HTTP 401');
  });
});
