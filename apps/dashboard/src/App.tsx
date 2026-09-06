import { useCallback, useEffect, useState } from 'react';
import {
  api, type ActivityResponse, type AgentRow, type Allocations, type ConfigResponse, type EventRow,
  type ListEntry, type Portfolio, type PositionRow, type Status, type TokenRow, type TradeRow,
  type TradeSummary,
} from './api';
import { BrandMark, duration } from './ui';
import { Overview } from './panels/Overview';
import { Agents } from './panels/Agents';
import { Scanner } from './panels/Scanner';
import { Trades } from './panels/Trades';
import { DecisionLog } from './panels/DecisionLog';
import { Settings } from './panels/Settings';
import { Activity } from './panels/Activity';

type Tab = 'overview' | 'agents' | 'scanner' | 'trades' | 'log' | 'activity' | 'settings';

const TABS: Array<[Tab, string]> = [
  ['overview', 'Overview'],
  ['agents', 'Agents'],
  ['scanner', 'Token scanner'],
  ['trades', 'Trade history'],
  ['log', 'Decision log'],
  ['activity', 'Activity'],
  ['settings', 'Settings'],
];

export default function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [status, setStatus] = useState<Status | null>(null);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [positions, setPositions] = useState<PositionRow[]>([]);
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [summary, setSummary] = useState<TradeSummary | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [lists, setLists] = useState<{ blacklist: ListEntry[]; whitelist: ListEntry[] } | null>(null);
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAgent, setBusyAgent] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [s, p, pos, a, t, tr, sum, ev, cfg, ls, act] = await Promise.all([
        api.status(), api.portfolio(), api.positions(), api.agents(), api.tokens(),
        api.trades(), api.tradeSummary(), api.events(), api.config(), api.lists(), api.activity(),
      ]);
      setStatus(s); setPortfolio(p); setPositions(pos); setAgents(a); setTokens(t);
      setTrades(tr); setSummary(sum); setEvents(ev); setConfig(cfg); setLists(ls); setActivity(act);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Polling keeps this simple. The API is local, so the cost is
    // negligible and there is no socket to reconnect after a server restart.
    const timer = setInterval(() => void refresh(), 8_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = useCallback(
    async (fn: () => Promise<unknown>, successMessage?: string) => {
      try {
        await fn();
        if (successMessage) setNotice(successMessage);
        await refresh();
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'That did not work.');
      }
    },
    [refresh],
  );

  const mode = status?.mode ?? 'paper';
  const killed = status?.killSwitch ?? false;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><BrandMark /> USF Console</div>
        <div className="brand-sub">Solana multi-agent</div>
        <nav className="nav">
          {TABS.map(([id, label]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        {status && (
          <div className="build-stamp" title={`Server started ${new Date(status.startedAt).toLocaleString()}`}>
            v{status.appVersion}
            <span> · up {duration(Date.now() - status.startedAt)}</span>
          </div>
        )}
      </aside>

      <main className="main">
        <div className="topbar">
          <h1>{TABS.find(([id]) => id === tab)?.[1]}</h1>
          <div className="row">
            <span className={`pill ${mode}`}>{mode} mode</span>
            {killed && <span className="pill danger">kill switch on</span>}
            <button
              className="btn"
              onClick={() => act(() => api.setKillSwitch(!killed), killed ? 'Trading may resume.' : 'No new positions will be opened.')}
            >
              {killed ? 'Release kill switch' : 'Kill switch'}
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                if (confirm('Close every open position at the current mark?')) {
                  void act(() => api.closeAll('Closed by hand from the dashboard.'), 'Positions closed.');
                }
              }}
            >
              Close all
            </button>
          </div>
        </div>

        {error && <div className="banner bad">{error}</div>}
        {notice && (
          <div className="banner warn" onClick={() => setNotice(null)} role="status">
            {notice} <span className="faint">(click to dismiss)</span>
          </div>
        )}
        {config?.liveRequestedButNotArmed && (
          <div className="banner warn">
            Live mode is set in the configuration, but the environment has not armed it, so paper mode
            is still in force. Set LIVE_TRADING_CONFIRMED and a wallet key in your .env file to go live.
          </div>
        )}
        {status && !status.wallet.configured && mode === 'live' && (
          <div className="banner bad">No wallet is configured, so nothing can be signed.</div>
        )}

        {tab === 'overview' && (
          <Overview portfolio={portfolio} positions={positions} status={status} summary={summary} />
        )}
        {tab === 'agents' && (
          <Agents
            agents={agents}
            busy={busyAgent}
            onRun={(id) => {
              setBusyAgent(id);
              void act(() => api.runAgent(id), `${id} finished a scan.`).finally(() => setBusyAgent(null));
            }}
          />
        )}
        {tab === 'scanner' && (
          <Scanner
            tokens={tokens}
            onList={(list, address) =>
              act(() => api.addToList(list, address, 'set from the token scanner'), `Added to the ${list}.`)
            }
          />
        )}
        {tab === 'trades' && <Trades trades={trades} />}
        {tab === 'log' && <DecisionLog events={events} />}
        {tab === 'activity' && (
          <Activity data={activity} onClear={() => act(() => api.clearActivity(), 'Feed cleared.')} />
        )}
        {tab === 'settings' && (
          <Settings
            data={config}
            lists={lists}
            status={status}
            message={notice}
            onPatch={(patch) => act(() => api.patchConfig(patch), 'Settings saved.')}
            onAllocations={(a: Allocations) => act(() => api.setAllocations(a), 'Allocation saved.')}
            onFund={(amount) => act(() => api.fund(amount), 'Paper balance updated.')}
            onRemoveList={(list, address) => act(() => api.removeFromList(list, address), 'Removed.')}
            onMode={(mode) =>
              act(async () => {
                const result = await api.setMode(mode);
                if (result.effectiveMode !== result.requestedMode) {
                  throw new Error(
                    `Set to ${result.requestedMode}, but still running on ${result.effectiveMode}. ` +
                      result.blockers.join(' '),
                  );
                }
              }, `Now running on ${mode}.`)
            }
          />
        )}
      </main>
    </div>
  );
}
