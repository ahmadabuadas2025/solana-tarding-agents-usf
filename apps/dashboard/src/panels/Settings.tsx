import { useEffect, useState } from 'react';
import {
  BUCKET_LABELS, type Allocations, type BucketId, type ConfigResponse, type ListEntry,
} from '../api';
import { Card, Empty, shorten } from '../ui';

interface FollowedWallet {
  address: string;
  label: string;
  enabled: boolean;
}

const BUCKETS: BucketId[] = ['copy_trading', 'hot_trading', 'hidden_gems', 'low_market_cap'];

const RISK_FIELDS: Array<[string, string, string]> = [
  ['maxPositionUsd', 'Max position (USD)', 'Hard ceiling on any single trade.'],
  ['minPositionUsd', 'Min position (USD)', 'Below this a trade is not worth making.'],
  ['maxPositionPctOfBucket', 'Max position (% of bucket)', ''],
  ['maxBucketExposurePct', 'Max bucket exposure (%)', ''],
  ['maxTotalExposurePct', 'Max total exposure (%)', ''],
  ['maxDailyLossPct', 'Max daily loss (%)', 'Trading halts for the day past this.'],
  ['maxOpenPositions', 'Max open positions', ''],
  ['maxOpenPositionsPerBucket', 'Max open per bucket', ''],
  ['stopLossPct', 'Stop loss (%)', ''],
  ['takeProfitPct', 'Take profit (%)', ''],
  ['trailingStopPct', 'Trailing stop (%)', 'Zero turns it off.'],
  ['maxSlippageBps', 'Max slippage (bps)', ''],
  ['minLiquidityUsd', 'Min liquidity (USD)', ''],
  ['maxTokenConcentrationPct', 'Max single token (%)', ''],
  ['duplicateTradeCooldownSec', 'Duplicate cooldown (s)', ''],
  ['maxTradesPerAgentPerHour', 'Max trades per agent per hour', ''],
  ['minSecurityScore', 'Min security score', ''],
];

export function Settings({
  data, lists, onPatch, onAllocations, onFund, onRemoveList,
}: {
  data: ConfigResponse | null;
  lists: { blacklist: ListEntry[]; whitelist: ListEntry[] } | null;
  onPatch: (patch: unknown) => void;
  onAllocations: (a: Allocations) => void;
  onFund: (amount: number) => void;
  onRemoveList: (list: 'blacklist' | 'whitelist', address: string) => void;
}) {
  const [alloc, setAlloc] = useState<Allocations | null>(null);
  const [risk, setRisk] = useState<Record<string, number>>({});
  const [fundAmount, setFundAmount] = useState('1000');

  useEffect(() => {
    if (!data) return;
    setAlloc(data.config.portfolio.allocations);
    const next: Record<string, number> = {};
    for (const [key] of RISK_FIELDS) {
      const value = data.config.risk[key];
      if (typeof value === 'number') next[key] = value;
    }
    setRisk(next);
  }, [data]);

  if (!data || !alloc) return <Empty>Loading configuration…</Empty>;

  const total = BUCKETS.reduce((acc, b) => acc + (alloc[b] ?? 0), 0);
  const balanced = Math.abs(total - 100) < 0.01;

  return (
    <>
      <div className="section">
        <Card
          title="Bucket allocation"
          action={
            <span className={`tag ${balanced ? 'ok' : 'bad'}`}>
              {total.toFixed(1)}% {balanced ? 'balanced' : 'must total 100%'}
            </span>
          }
        >
          <div className="grid k4" style={{ gap: 12 }}>
            {BUCKETS.map((bucket) => (
              <label className="field" key={bucket}>
                <span>{BUCKET_LABELS[bucket]}</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={alloc[bucket]}
                  onChange={(e) => setAlloc({ ...alloc, [bucket]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <div className="row">
            <button className="btn primary" disabled={!balanced} onClick={() => onAllocations(alloc)}>
              Save allocation
            </button>
            <span className="faint" style={{ fontSize: 12 }}>
              Only uninvested cash moves. Open positions keep the bucket they were opened in.
            </span>
          </div>
        </Card>
      </div>

      <div className="section">
        <Card title="Risk limits">
          <div className="grid k4" style={{ gap: 12 }}>
            {RISK_FIELDS.map(([key, label, hint]) => (
              <label className="field" key={key}>
                <span title={hint}>{label}</span>
                <input
                  type="number"
                  value={risk[key] ?? 0}
                  onChange={(e) => setRisk({ ...risk, [key]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <button className="btn primary" onClick={() => onPatch({ risk })}>Save risk limits</button>
        </Card>
      </div>

      <div className="section grid k2">
        <Card title="Agents">
          {Object.entries(data.config.agents).map(([id, cfg]) => (
            <div className="bucket-row" key={id}>
              <div className="bucket-name">
                <b>{id.replace(/_/g, ' ')}</b>
                <span className="faint mono" style={{ fontSize: 11 }}>
                  every {Math.round(Number(cfg.intervalSec ?? 0) / 60)} min
                  {cfg.minScore != null && ` · min score ${String(cfg.minScore)}`}
                </span>
              </div>
              <button
                className="btn ghost"
                onClick={() => onPatch({ agents: { [id]: { enabled: !cfg.enabled } } })}
              >
                {cfg.enabled ? 'Turn off' : 'Turn on'}
              </button>
            </div>
          ))}
        </Card>

        <Card title="Paper balance">
          <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
            Add or remove simulated cash. It is split across the buckets by their allocation.
            Live balances come from the wallet and cannot be set here.
          </p>
          <div className="row">
            <input
              type="number"
              value={fundAmount}
              onChange={(e) => setFundAmount(e.target.value)}
              style={{ width: 160 }}
            />
            <button className="btn" onClick={() => onFund(Number(fundAmount))}>Add</button>
            <button className="btn" onClick={() => onFund(-Number(fundAmount))}>Remove</button>
          </div>
        </Card>
      </div>

      <div className="section">
        <WalletsCard
          wallets={(data.config.agents.copy_trade.followedWallets as FollowedWallet[] | undefined) ?? []}
          onSave={(wallets) => onPatch({ agents: { copy_trade: { followedWallets: wallets } } })}
        />
      </div>

      <div className="section grid k2">
        <ListCard
          title="Blacklist"
          entries={lists?.blacklist ?? []}
          empty="Nothing blocked. The security agent adds tokens here when it finds a critical flaw."
          onRemove={(address) => onRemoveList('blacklist', address)}
        />
        <ListCard
          title="Whitelist"
          entries={lists?.whitelist ?? []}
          empty="Nothing whitelisted. A whitelist can soften a rules rejection, never a critical one."
          onRemove={(address) => onRemoveList('whitelist', address)}
        />
      </div>
    </>
  );
}

/**
 * The copy-trade agent copies trades from wallets on this list, and only
 * this list — it never discovers wallets on its own. An empty list is why it
 * runs every cycle scanning zero tokens: there is nothing for it to follow.
 */
function WalletsCard({
  wallets, onSave,
}: { wallets: FollowedWallet[]; onSave: (wallets: FollowedWallet[]) => void }) {
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  const add = () => {
    const trimmed = address.trim();
    if (trimmed.length < 32) {
      setError('That does not look like a Solana wallet address.');
      return;
    }
    if (wallets.some((w) => w.address === trimmed)) {
      setError('Already following that wallet.');
      return;
    }
    setError('');
    onSave([...wallets, { address: trimmed, label: label.trim(), enabled: true }]);
    setAddress('');
    setLabel('');
  };

  const toggle = (target: string) => {
    onSave(wallets.map((w) => (w.address === target ? { ...w, enabled: !w.enabled } : w)));
  };

  const remove = (target: string) => {
    onSave(wallets.filter((w) => w.address !== target));
  };

  return (
    <Card title={`Copy trade — followed wallets (${wallets.length})`}>
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        The copy-trade agent only ever watches wallets added here — it never finds them on its own.
        With none followed, it has nothing to copy and every run scans zero tokens.
      </p>
      {wallets.length === 0 ? (
        <Empty>No wallets followed yet. Paste one below to start watching it.</Empty>
      ) : (
        wallets.map((wallet) => (
          <div className="bucket-row" key={wallet.address}>
            <div className="bucket-name">
              <b>{wallet.label || shorten(wallet.address, 6)}</b>
              <span className="faint mono" style={{ fontSize: 11 }}>{shorten(wallet.address, 6)}</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => toggle(wallet.address)}>
                {wallet.enabled ? 'Pause' : 'Resume'}
              </button>
              <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => remove(wallet.address)}>
                Remove
              </button>
            </div>
          </div>
        ))
      )}
      <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        <input
          placeholder="Wallet address"
          value={address}
          onChange={(e) => { setAddress(e.target.value); setError(''); }}
          style={{ minWidth: 260 }}
        />
        <input
          placeholder="Label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          style={{ width: 160 }}
        />
        <button className="btn primary" onClick={add}>Follow wallet</button>
      </div>
      {error && <p style={{ color: 'var(--bad, #e5484d)', fontSize: 12, marginBottom: 0 }}>{error}</p>}
    </Card>
  );
}

function ListCard({
  title, entries, empty, onRemove,
}: { title: string; entries: ListEntry[]; empty: string; onRemove: (a: string) => void }) {
  return (
    <Card title={`${title} (${entries.length})`}>
      {entries.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        entries.map((entry) => (
          <div className="bucket-row" key={entry.tokenAddress}>
            <div className="bucket-name">
              <b>{entry.symbol || shorten(entry.tokenAddress, 6)}</b>
              <span className="faint" style={{ fontSize: 11 }}>{entry.reason || entry.source}</span>
            </div>
            <button
              className="btn ghost"
              style={{ padding: '4px 10px', fontSize: 11 }}
              onClick={() => onRemove(entry.tokenAddress)}
            >
              Remove
            </button>
          </div>
        ))
      )}
    </Card>
  );
}
