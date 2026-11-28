import { useCallback, useEffect, useState } from 'react';
import { AGENT_LABELS, api, type ReviewReport, type ReviewTrade } from '../api';
import { Card, Empty, Money, dateTime } from '../ui';

const EXIT_LABELS: Record<string, string> = {
  stop_loss: 'stop loss', take_profit: 'take profit', trailing_stop: 'trailing stop',
  mirror_exit: 'leader sold', max_hold: 'max hold', stale: 'gave up (stale)', max_loss: 'loss ceiling',
  break_even: 'break-even', manual: 'manual', other: 'other',
};

function TradeCard({ title, trade, tone }: { title: string; trade: ReviewTrade | null; tone: 'ok' | 'bad' }) {
  return (
    <Card title={title}>
      {!trade ? (
        <Empty>None in this window.</Empty>
      ) : (
        <>
          <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
            <b style={{ fontSize: 18 }}>{trade.symbol}</b>
            <span className="dim">{AGENT_LABELS[trade.agent] ?? trade.agent}</span>
            <span className={`tag ${tone}`}>{EXIT_LABELS[trade.exit] ?? trade.exit}</span>
          </div>
          <div style={{ fontSize: 22, margin: '8px 0' }}>
            <Money value={trade.pnlUsd} />
            {trade.pnlPct != null && <span className="dim" style={{ fontSize: 14 }}> ({trade.pnlPct > 0 ? '+' : ''}{trade.pnlPct}%)</span>}
          </div>
          <div className="faint" style={{ fontSize: 12 }}>
            {trade.heldHours != null && `Held ${trade.heldHours}h. `}
            {trade.afterExitPct != null && `Since we sold it has moved ${trade.afterExitPct > 0 ? '+' : ''}${trade.afterExitPct}%.`}
          </div>
          <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>{trade.reason}</div>
        </>
      )}
    </Card>
  );
}

export function Review({ onNotice }: { onNotice: (m: string) => void }) {
  const [reports, setReports] = useState<ReviewReport[] | null>(null);
  const [cfg, setCfg] = useState<{ enabled: boolean; lookbackDays: number; autoApply: boolean; intervalHours: number } | null>(null);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.reviews();
      setReports(res.reports);
      setCfg(res.config);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load reviews.');
    }
  }, []);
  useEffect(() => void load(), [load]);

  const act = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      onNotice(message);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  const patch = (next: Partial<NonNullable<typeof cfg>>) =>
    act(() => api.patchConfig({ review: next }), 'Review settings saved.');

  const report = reports?.[selected] ?? null;

  return (
    <>
      <div className="section">
        <Card
          title="Review agent"
          action={
            <button className="btn primary" disabled={busy} onClick={() => void act(async () => { await api.runReview(); setSelected(0); }, 'Review finished.')}>
              {busy ? 'Reviewing…' : 'Run review now'}
            </button>
          }
        >
          <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
            Every {cfg?.intervalHours ?? 24} hours it reads the closed trades, finds the biggest win and loss,
            explains why each strategy worked or not, and adjusts a short list of settings in small steps
            (stops, profit targets, minimum score, trade size). It never changes live/paper mode, the wallet,
            the kill switch or the loss limits. Every change can be reverted.
          </p>
          {cfg && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 18 }}>
              <label className="row" style={{ gap: 8 }}>
                <span className="dim">Read the last</span>
                {[1, 3, 7].map((d) => (
                  <button key={d} className={`btn ${cfg.lookbackDays === d ? 'primary' : 'ghost'}`} disabled={busy}
                    onClick={() => void patch({ lookbackDays: d })}>
                    {d} day{d > 1 ? 's' : ''}
                  </button>
                ))}
              </label>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={cfg.autoApply} disabled={busy}
                  onChange={(e) => void patch({ autoApply: e.target.checked })} />
                <span>Apply changes automatically</span>
              </label>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={cfg.enabled} disabled={busy}
                  onChange={(e) => void patch({ enabled: e.target.checked })} />
                <span>Run every {cfg.intervalHours}h</span>
              </label>
            </div>
          )}
          {error && <div className="banner bad" style={{ marginTop: 12 }}>{error}</div>}
        </Card>
      </div>

      {reports && reports.length === 0 && (
        <Card><Empty>No review yet. The first one runs once there are closed trades, or press Run review now.</Empty></Card>
      )}

      {report && (
        <>
          <div className="section">
            <Card
              title={`Review of the last ${report.lookbackDays} day${report.lookbackDays > 1 ? 's' : ''}`}
              action={
                <select value={selected} onChange={(e) => setSelected(Number(e.target.value))} style={{ width: 'auto' }}>
                  {reports!.map((r, i) => (
                    <option key={r.id} value={i}>
                      {dateTime(r.createdAt)} · {r.summary.totals.pnlUsd >= 0 ? '+' : '-'}${Math.abs(r.summary.totals.pnlUsd).toFixed(2)}
                    </option>
                  ))}
                </select>
              }
            >
              <div className="grid k4" style={{ gap: 12, marginBottom: 14 }}>
                <div><div className="stat-label">Closed trades</div><div style={{ fontSize: 20 }}>{report.summary.totals.trades}</div></div>
                <div><div className="stat-label">Win rate</div><div style={{ fontSize: 20 }}>{Math.round(report.summary.totals.winRate * 100)}%</div></div>
                <div><div className="stat-label">Result</div><div style={{ fontSize: 20 }}><Money value={report.summary.totals.pnlUsd} /></div></div>
                <div><div className="stat-label">Settings changed</div><div style={{ fontSize: 20 }}>{report.changes.filter((c) => c.status === 'applied').length}</div></div>
              </div>
              <div className="stat-label">What the reviewer says</div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6, marginTop: 6 }}>{report.explanation}</div>
            </Card>
          </div>

          <div className="section grid k2">
            <TradeCard title="Biggest gain" trade={report.summary.best} tone="ok" />
            <TradeCard title="Biggest loss" trade={report.summary.worst} tone="bad" />
          </div>

          <div className="section">
            <Card title="By strategy">
              <div className="scroll-x">
                <table>
                  <thead>
                    <tr>
                      <th>Strategy</th><th className="num">Exits</th><th className="num">Win rate</th>
                      <th className="num">Result</th><th className="num">Avg win</th><th className="num">Avg loss</th>
                      <th>How positions closed</th><th>Stop-outs that recovered</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.summary.agents.map((a) => (
                      <tr key={a.agent}>
                        <td><b>{AGENT_LABELS[a.agent] ?? a.agent}</b></td>
                        <td className="num">{a.trades}</td>
                        <td className="num">{a.trades ? `${Math.round(a.winRate * 100)}%` : '–'}</td>
                        <td className="num"><Money value={a.pnlUsd} /></td>
                        <td className="num dim">{a.avgWinUsd ? `$${a.avgWinUsd.toFixed(2)}` : '–'}</td>
                        <td className="num dim">{a.avgLossUsd ? `$${a.avgLossUsd.toFixed(2)}` : '–'}</td>
                        <td className="dim" style={{ fontSize: 12 }}>
                          {Object.entries(a.exits).map(([k, v]) => `${EXIT_LABELS[k] ?? k} ${v}`).join(' · ') || '–'}
                        </td>
                        <td className="dim">{a.stopOuts ? `${a.stopRecovered} of ${a.stopOuts}` : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="section">
            <Card
              title="Setting changes"
              action={
                report.changes.some((c) => c.status === 'applied') ? (
                  <button className="btn ghost" disabled={busy}
                    onClick={() => void act(() => api.revertReview(report.id), 'Changes reverted.')}>
                    Revert these changes
                  </button>
                ) : undefined
              }
            >
              {report.changes.length === 0 ? (
                <Empty>No changes. Either the numbers gave no clear reason to change anything, or a strategy had too few trades to judge.</Empty>
              ) : (
                <table>
                  <thead><tr><th>Setting</th><th className="num">From</th><th className="num">To</th><th>Status</th><th>Why</th></tr></thead>
                  <tbody>
                    {report.changes.map((c) => (
                      <tr key={c.path.join('.')}>
                        <td><b>{c.label}</b></td>
                        <td className="num">{c.from}</td>
                        <td className="num">{c.to}</td>
                        <td>
                          <span className={`tag ${c.status === 'applied' ? 'ok' : c.status === 'reverted' ? 'warn' : ''}`}>{c.status}</span>
                          {c.skipReason && <div className="faint" style={{ fontSize: 11 }}>{c.skipReason}</div>}
                        </td>
                        <td className="dim" style={{ fontSize: 12 }}>{c.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
