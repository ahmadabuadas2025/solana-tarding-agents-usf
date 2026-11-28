import { useEffect, useState } from 'react';
import {
  api, BUCKET_LABELS, type Allocations, type BucketId, type ConfigResponse, type CopyTradeWallets, type Wallet,
} from '../api';
import { ago, Card, Empty, shorten, usd } from '../ui';

interface FollowedWallet {
  address: string;
  label: string;
  enabled: boolean;
  source?: 'manual' | 'auto';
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
  ['stopLossPct', 'Stop loss (%)', 'Not used by copy trades or hidden gems, which have their own exits below.'],
  ['takeProfitPct', 'Take profit (%)', 'Not used by copy trades or hidden gems, which have their own exits below.'],
  ['trailingStopPct', 'Trailing stop (%)', 'Zero turns it off. Not used by copy trades or hidden gems.'],
  ['maxSlippageBps', 'Max slippage (bps)', ''],
  ['minLiquidityUsd', 'Min liquidity (USD)', ''],
  ['maxTokenConcentrationPct', 'Max single token (%)', ''],
  ['duplicateTradeCooldownSec', 'Duplicate cooldown (s)', ''],
  ['maxTradesPerAgentPerHour', 'Max trades per agent per hour', ''],
  ['minSecurityScore', 'Min security score', ''],
];

export function Settings({
  data, wallet, onPatch, onAllocations, onDiscover, onFund, onSaveKey, onRemoveKey,
}: {
  data: ConfigResponse | null;
  wallet: Wallet | null;
  onPatch: (patch: unknown) => void;
  onAllocations: (a: Allocations) => void;
  onDiscover: () => Promise<unknown> | void;
  onFund: (amount: number) => void;
  onSaveKey: (privateKey: string) => Promise<void>;
  onRemoveKey: () => Promise<void>;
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
        <WalletKeyCard wallet={wallet} onSave={onSaveKey} onRemove={onRemoveKey} />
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

      <div className="section">
        <WalletsCard
          wallets={(data.config.agents.copy_trade.followedWallets as FollowedWallet[] | undefined) ?? []}
          onSave={(wallets) => onPatch({ agents: { copy_trade: { followedWallets: wallets } } })}
          onDiscover={onDiscover}
        />
      </div>

      <div className="section">
        <CopyExitsCard
          mirrorExits={data.config.agents.copy_trade.mirrorExits !== false}
          exits={(data.config.agents.copy_trade.exits as CopyExits | undefined) ?? DEFAULT_EXITS}
          onSave={(mirrorExits, exits) => onPatch({ agents: { copy_trade: { mirrorExits, exits } } })}
        />
      </div>

      <div className="section">
        <GemExitsCard
          exits={(data.config.agents.hidden_gem.exits as GemExits | undefined) ?? DEFAULT_GEM_EXITS}
          onSave={(exits) => onPatch({ agents: { hidden_gem: { exits } } })}
        />
      </div>
    </>
  );
}

interface CopyExits {
  mirrorPartialSells: boolean;
  minLeaderSellPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldHours: number;
}

const DEFAULT_EXITS: CopyExits = {
  mirrorPartialSells: true, minLeaderSellPct: 10, stopLossPct: 25, takeProfitPct: 0, maxHoldHours: 48,
};

const EXIT_FIELDS: Array<[keyof Omit<CopyExits, 'mirrorPartialSells'>, string, string]> = [
  ['minLeaderSellPct', 'Ignore leader trims under (%)', 'A sale smaller than this share of the leader\'s holding is treated as noise.'],
  ['stopLossPct', 'Safety stop (%)', 'Sell everything this far below entry. 0 turns it off; the per-trade loss ceiling still applies.'],
  ['takeProfitPct', 'Take profit (%)', '0 = off, so the leader decides when to take profit.'],
  ['maxHoldHours', 'Max hold (hours)', 'Close anyway after this long if the leader never sells. 0 = off.'],
];

/**
 * How copied positions exit. The leader's sells drive it; the rest is a
 * safety net. Applies to positions already open as well as new ones.
 */
function CopyExitsCard({
  mirrorExits, exits, onSave,
}: {
  mirrorExits: boolean;
  exits: CopyExits;
  onSave: (mirrorExits: boolean, exits: CopyExits) => void;
}) {
  const [mirror, setMirror] = useState(mirrorExits);
  const [draft, setDraft] = useState<CopyExits>(exits);
  useEffect(() => {
    setMirror(mirrorExits);
    setDraft(exits);
  }, [mirrorExits, exits.mirrorPartialSells, exits.minLeaderSellPct, exits.stopLossPct, exits.takeProfitPct, exits.maxHoldHours]);

  return (
    <Card title="Copy trade exits">
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        A copied position sells when the wallet it copied sells. With proportional selling on, if the
        leader sells 30% of its tokens we sell 30% of ours. The global stop loss, take profit and
        trailing stop do not apply here; these settings do, including to positions already open.
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 18, marginBottom: 12 }}>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} />
          <span>Sell when the leader sells</span>
        </label>
        <label className="row" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={draft.mirrorPartialSells}
            disabled={!mirror}
            onChange={(e) => setDraft({ ...draft, mirrorPartialSells: e.target.checked })}
          />
          <span title="Off: sell everything once the leader has sold half.">Sell the same share as the leader</span>
        </label>
      </div>
      <div className="grid k4" style={{ gap: 12 }}>
        {EXIT_FIELDS.map(([key, label, hint]) => (
          <label className="field" key={key}>
            <span title={hint}>{label}</span>
            <input
              type="number"
              min={0}
              value={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <button className="btn primary" onClick={() => onSave(mirror, draft)}>Save copy trade exits</button>
    </Card>
  );
}

/**
 * The trading wallet's private key.
 *
 * The key goes one way: typed here, encrypted, stored, and never sent back.
 * Once saved, live trading is armed immediately — the Go live button stops
 * being disabled and no restart is involved. What is shown afterwards is the
 * derived public address, which is the useful half anyway: it is how you
 * confirm the right wallet went in.
 */
function WalletKeyCard({
  wallet, onSave, onRemove,
}: {
  wallet: Wallet | null;
  onSave: (privateKey: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const [entry, setEntry] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const configured = wallet?.configured ?? false;
  const balance = wallet?.balance;
  const showForm = editing || !configured;

  const save = async () => {
    setBusy(true);
    try {
      await onSave(entry);
      setEntry('');
      setReveal(false);
      setEditing(false);
    } catch {
      // Already surfaced as a toast. Leave the key in the box to be corrected.
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await onRemove();
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Trading wallet"
      action={
        <span className={`tag ${configured ? 'ok' : 'warn'}`}>
          {configured ? `key stored${wallet?.source === 'env' ? ' (.env)' : ''}` : 'no key'}
        </span>
      }
    >
      {configured && (
        <div className="grid k2" style={{ gap: 12, marginBottom: 14 }}>
          <div>
            <div className="stat-label">Private key</div>
            <div className="mono" style={{ fontSize: 15, letterSpacing: 2 }}>
              ••••••••••••••••••••
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>
              Encrypted on this machine. It is never shown again or sent to the browser.
            </div>
          </div>
          <div>
            <div className="stat-label">Wallet address</div>
            <div className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>
              {wallet?.address}
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>
              {balance?.solBalance != null
                ? `${balance.solBalance.toFixed(4)} SOL${
                    balance.balanceUsd != null ? ` · ${usd(balance.balanceUsd)}` : ''
                  }`
                : balance?.error
                  ? `Balance unavailable: ${balance.error}`
                  : 'Reading the balance…'}
            </div>
          </div>
        </div>
      )}

      {wallet?.error && (
        <div className="banner bad" style={{ marginBottom: 14 }}>{wallet.error}</div>
      )}

      {showForm ? (
        <>
          <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
            Paste the private key of the Solana wallet you want the bot to trade with. Phantom and
            Solflare copy it as base58; a <code>solana-keygen</code> keyfile array works too. Saving
            it is all that is needed to go live — there is nothing else to configure.
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input
              type={reveal ? 'text' : 'password'}
              placeholder="Private key"
              autoComplete="off"
              spellCheck={false}
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              style={{ minWidth: 320, flex: 1, fontFamily: 'var(--mono, monospace)' }}
            />
            <button className="btn ghost" type="button" onClick={() => setReveal(!reveal)}>
              {reveal ? 'Hide' : 'Show'}
            </button>
            <button className="btn primary" disabled={busy || !entry.trim()} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save key'}
            </button>
            {configured && (
              <button className="btn ghost" disabled={busy} onClick={() => { setEditing(false); setEntry(''); }}>
                Cancel
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => setEditing(true)}>
            Replace key
          </button>
          {wallet?.source === 'settings' && (
            <button className="btn ghost" disabled={busy} onClick={() => void remove()}>
              Remove key
            </button>
          )}
          <span className="faint" style={{ fontSize: 12 }}>
            {wallet?.source === 'env'
              ? 'This key comes from WALLET_PRIVATE_KEY in .env. Saving one here overrides it.'
              : 'Removing the key drops the bot back to paper mode.'}
          </span>
        </div>
      )}
    </Card>
  );
}

/**
 * The wallets the copy-trade agent follows. "Auto" rows are replaced by each
 * top-wallet refresh; wallets added by hand and paused rows are left alone.
 */
function WalletsCard({
  wallets, onSave, onDiscover,
}: {
  wallets: FollowedWallet[];
  onSave: (wallets: FollowedWallet[]) => void;
  onDiscover: () => Promise<unknown> | void;
}) {
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState<CopyTradeWallets | null>(null);
  const [finding, setFinding] = useState(false);

  useEffect(() => {
    api.copyTradeWallets().then(setStatus).catch(() => setStatus(null));
  }, [wallets]);

  const discovery = status?.discovery;
  const scoreOf = (target: string) => status?.followed.find((w) => w.address === target)?.score ?? null;

  const findNow = async () => {
    setFinding(true);
    try {
      await onDiscover();
      setStatus(await api.copyTradeWallets());
    } finally {
      setFinding(false);
    }
  };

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
    onSave([...wallets, { address: trimmed, label: label.trim(), enabled: true, source: 'manual' }]);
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
    <Card
      title={`Copy trade — followed wallets (${wallets.length})`}
      action={
        <button className="btn primary" disabled={finding || discovery?.running} onClick={() => void findNow()}>
          {finding || discovery?.running ? 'Finding wallets…' : 'Find top wallets now'}
        </button>
      }
    >
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        The top {status?.settings.topN ?? 5} profitable wallets are refreshed every{' '}
        {status?.settings.intervalHours ?? 24} hours. Fewer are followed when fewer qualify.
        Wallets you add by hand are always kept.
      </p>
      <p className="faint" style={{ fontSize: 12 }}>
        {discovery?.lastRunAt
          ? `Last refresh ${ago(discovery.lastRunAt)}: ${discovery.lastStatus}` +
            (discovery.notes ? `, ${discovery.notes.ranked.length} of ${discovery.notes.candidatesScored} wallets qualified` : '')
          : 'No refresh has run yet.'}
        {discovery?.nextRunAt ? ` · next ${new Date(discovery.nextRunAt).toLocaleString()}` : ''}
      </p>
      {discovery?.lastStatus === 'error' && discovery.lastError && (
        <p style={{ color: 'var(--bad, #e5484d)', fontSize: 12 }}>{discovery.lastError}</p>
      )}
      {wallets.length === 0 ? (
        <Empty>No wallets followed yet. Find the top wallets or paste one below.</Empty>
      ) : (
        wallets.map((wallet) => (
          <div className="bucket-row" key={wallet.address}>
            <div className="bucket-name">
              <b>{wallet.label || shorten(wallet.address, 6)}</b>
              <span className="faint mono" style={{ fontSize: 11 }}>
                {shorten(wallet.address, 6)}
                {` · ${wallet.source === 'auto' ? 'auto' : 'manual'}`}
                {scoreOf(wallet.address) != null && ` · score ${scoreOf(wallet.address)!.toFixed(0)}`}
              </span>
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


interface GemExits {
  graceHours: number;
  stopLossPct: number;
  takeProfitSteps: Array<{ gainPct: number; sellPct: number }>;
  breakEvenAfterFirstStep: boolean;
  trailingStopPct: number;
  trailingActivatePct: number;
  staleAfterHours: number;
  staleMinGainPct: number;
}

const DEFAULT_GEM_EXITS: GemExits = {
  graceHours: 6,
  stopLossPct: 20,
  takeProfitSteps: [{ gainPct: 50, sellPct: 33 }, { gainPct: 100, sellPct: 33 }],
  breakEvenAfterFirstStep: true,
  trailingStopPct: 30,
  trailingActivatePct: 40,
  staleAfterHours: 72,
  staleMinGainPct: 10,
};

const GEM_FIELDS: Array<[Exclude<keyof GemExits, 'takeProfitSteps' | 'breakEvenAfterFirstStep'>, string, string]> = [
  ['graceHours', 'Grace period (hours)', 'No stop loss for this long after buying, only the per-trade loss ceiling.'],
  ['stopLossPct', 'Stop loss after grace (%)', '0 turns it off.'],
  ['trailingStopPct', 'Trailing stop (%)', 'How far the rest may fall from its high. 0 turns it off.'],
  ['trailingActivatePct', 'Trail starts at gain (%)', 'The trailing stop only arms once the high is this far above entry.'],
  ['staleAfterHours', 'Give up after (hours)', 'A gem that has not moved by then is sold to free the cash. 0 turns it off.'],
  ['staleMinGainPct', 'Unless up at least (%)', ''],
];

/**
 * How hidden gems exit. They need time to be found, so there is a grace
 * period, profit comes off in steps and the remainder rides a trailing stop.
 */
function GemExitsCard({ exits, onSave }: { exits: GemExits; onSave: (exits: GemExits) => void }) {
  const [draft, setDraft] = useState<GemExits>(exits);
  const key = JSON.stringify(exits);
  useEffect(() => setDraft(JSON.parse(key) as GemExits), [key]);

  const steps = draft.takeProfitSteps;
  const totalSell = steps.reduce((a, b) => a + b.sellPct, 0);
  const setStep = (i: number, field: 'gainPct' | 'sellPct', value: number) =>
    setDraft({ ...draft, takeProfitSteps: steps.map((st, j) => (j === i ? { ...st, [field]: value } : st)) });

  return (
    <Card
      title="Hidden gem exits"
      action={<span className={`tag ${totalSell <= 100 ? 'ok' : 'bad'}`}>{totalSell}% sold in steps</span>}
    >
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        A gem needs time. For the grace period after buying, dips are ignored (only the per-trade loss
        ceiling in Risk limits applies). Profit is taken in steps of the original size, and what is left
        rides a trailing stop. The global stop loss and take profit do not apply to hidden gems.
      </p>
      <div className="grid k4" style={{ gap: 12 }}>
        {GEM_FIELDS.map(([k, label, hint]) => (
          <label className="field" key={k}>
            <span title={hint}>{label}</span>
            <input
              type="number"
              value={draft[k]}
              onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <div className="stat-label" style={{ margin: '6px 0 8px' }}>Take profit steps</div>
      {steps.map((step, i) => (
        <div className="row" key={i} style={{ marginBottom: 8, flexWrap: 'wrap' }}>
          <span className="faint" style={{ fontSize: 12 }}>At</span>
          <input type="number" min={1} value={step.gainPct} style={{ width: 90 }}
            onChange={(e) => setStep(i, 'gainPct', Number(e.target.value))} />
          <span className="faint" style={{ fontSize: 12 }}>% gain, sell</span>
          <input type="number" min={0} max={100} value={step.sellPct} style={{ width: 90 }}
            onChange={(e) => setStep(i, 'sellPct', Number(e.target.value))} />
          <span className="faint" style={{ fontSize: 12 }}>% of the original position</span>
          <button className="btn ghost" onClick={() =>
            setDraft({ ...draft, takeProfitSteps: steps.filter((_, j) => j !== i) })}>Remove</button>
        </div>
      ))}
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {steps.length < 6 && (
          <button className="btn ghost" onClick={() => setDraft({
            ...draft,
            takeProfitSteps: [...steps, { gainPct: (steps.at(-1)?.gainPct ?? 50) * 2, sellPct: 20 }],
          })}>Add step</button>
        )}
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={draft.breakEvenAfterFirstStep}
            onChange={(e) => setDraft({ ...draft, breakEvenAfterFirstStep: e.target.checked })} />
          <span>After the first step, close the rest if it falls back to the entry price</span>
        </label>
      </div>
      <button className="btn primary" disabled={totalSell > 100} onClick={() => onSave(draft)}>
        Save hidden gem exits
      </button>
    </Card>
  );
}
