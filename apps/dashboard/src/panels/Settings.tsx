import { useEffect, useState } from 'react';
import {
  BUCKET_LABELS, type Allocations, type BucketId, type ConfigResponse, type ListEntry, type Status,
} from '../api';
import { Card, Empty, shorten } from '../ui';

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
  data, lists, status, onPatch, onAllocations, onFund, onRemoveList, onMode, message,
}: {
  data: ConfigResponse | null;
  lists: { blacklist: ListEntry[]; whitelist: ListEntry[] } | null;
  status: Status | null;
  onPatch: (patch: unknown) => void;
  onAllocations: (a: Allocations) => void;
  onFund: (amount: number) => void;
  onRemoveList: (list: 'blacklist' | 'whitelist', address: string) => void;
  onMode: (mode: 'paper' | 'live') => void;
  message: string | null;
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
      {message && <div className="banner warn">{message}</div>}

      <div className="section">
        <ModeCard data={data} status={status} onMode={onMode} />
      </div>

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
 * Paper and live.
 *
 * Live needs two independent switches: this one, and the confirmation phrase in
 * the environment file. This card shows exactly which of them are satisfied
 * rather than letting the request fail quietly back to paper.
 */
function ModeCard({
  data, status, onMode,
}: { data: ConfigResponse; status: Status | null; onMode: (m: 'paper' | 'live') => void }) {
  const effective = data.effectiveMode;
  const configured = data.config.mode;
  const blockers = status?.liveBlockers ?? [];
  const ready = status?.liveReady ?? false;
  const wallet = status?.wallet;

  return (
    <Card
      title="Trading mode"
      action={<span className={`tag ${effective === 'live' ? 'bad' : 'ok'}`}>running on {effective}</span>}
    >
      {configured !== effective && (
        <div className="banner warn" style={{ marginBottom: 14 }}>
          The configuration asks for <b>{configured}</b>, but the system is running on <b>{effective}</b>.
          The blockers below are why.
        </div>
      )}

      <div className="grid k2" style={{ gap: 14, marginBottom: 16 }}>
        <div>
          <div className="stat-label">Wallet</div>
          <div className="mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>
            {wallet?.address ? (
              wallet.address
            ) : (
              <span className="dim">Not configured. Paper trading does not need one.</span>
            )}
          </div>
          {wallet?.error && <div className="down" style={{ fontSize: 12, marginTop: 5 }}>{wallet.error}</div>}
        </div>
        <div>
          <div className="stat-label">Environment armed</div>
          <div className="mono" style={{ fontSize: 13 }}>
            {status?.liveArmed
              ? <span className="up">LIVE_TRADING_CONFIRMED is set</span>
              : <span className="dim">LIVE_TRADING_CONFIRMED is not set</span>}
          </div>
        </div>
      </div>

      {blockers.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div className="stat-label">Still blocking live trading</div>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20, color: 'var(--text-dim)', fontSize: 13.5 }}>
            {blockers.map((b) => <li key={b}>{b}</li>)}
          </ul>
        </div>
      )}

      <div className="row">
        <button
          className={`btn ${effective === 'paper' ? 'primary' : ''}`}
          disabled={configured === 'paper'}
          onClick={() => onMode('paper')}
        >
          Use paper money
        </button>
        <button
          className="btn"
          disabled={configured === 'live'}
          onClick={() => {
            const warning = ready
              ? 'Switch to LIVE trading? Real transactions will be sent from your wallet.'
              : 'Live trading is not fully armed yet, so the system will stay on paper. Set the mode anyway?';
            if (confirm(warning)) onMode('live');
          }}
        >
          {ready ? 'Switch to my live wallet' : 'Set live (not armed yet)'}
        </button>
      </div>

      {!ready && (
        <p className="note" style={{ marginTop: 12 }}>
          To finish arming live trading, add these to your <span className="mono">.env</span> file and
          restart: <span className="mono">TRADING_MODE=live</span>,{' '}
          <span className="mono">LIVE_TRADING_CONFIRMED=I_UNDERSTAND_LIVE_TRADING_RISK</span> and your{' '}
          <span className="mono">WALLET_PRIVATE_KEY</span>. Both switches have to agree before a real
          transaction can be sent.
        </p>
      )}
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
