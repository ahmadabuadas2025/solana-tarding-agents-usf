import { BUCKET_LABELS, type Portfolio, type PositionRow, type Status, type TradeSummary } from '../api';
import { Card, Empty, Money, Pct, Stat, ago, price, shorten, usd } from '../ui';

export function Overview({
  portfolio, positions, status, summary,
}: {
  portfolio: Portfolio | null;
  positions: PositionRow[];
  status: Status | null;
  summary: TradeSummary | null;
}) {
  if (!portfolio) return <Empty>Loading the portfolio…</Empty>;

  const dailyPct =
    portfolio.totalValueUsd - portfolio.dailyPnlUsd !== 0
      ? (portfolio.dailyPnlUsd / (portfolio.totalValueUsd - portfolio.dailyPnlUsd)) * 100
      : 0;

  return (
    <>
      <div className="section grid k4">
        <Stat
          label="Total portfolio"
          value={usd(portfolio.totalValueUsd)}
          sub={`${portfolio.openPositions} open position${portfolio.openPositions === 1 ? '' : 's'}`}
        />
        <Stat
          label="Total profit and loss"
          value={<Money value={portfolio.realizedPnlUsd + portfolio.unrealizedPnlUsd} />}
          sub={`${usd(portfolio.realizedPnlUsd)} realised, ${usd(portfolio.unrealizedPnlUsd)} on paper`}
        />
        <Stat
          label="Today"
          value={<Money value={portfolio.dailyPnlUsd} />}
          sub={<Pct value={dailyPct} />}
        />
        <Stat
          label="Available cash"
          value={usd(portfolio.cashUsd)}
          sub={`${usd(portfolio.investedUsd)} invested, drawdown ${portfolio.drawdownPct.toFixed(1)}%`}
        />
      </div>

      <div className="section">
        <Card title="The four buckets">
          {portfolio.buckets.map((bucket) => {
            const pnl = bucket.realizedPnlUsd + bucket.unrealizedPnlUsd;
            const used = bucket.allocatedUsd > 0 ? (bucket.investedUsd / bucket.allocatedUsd) * 100 : 0;
            return (
              <div className="bucket-row" key={bucket.bucket}>
                <div className="bucket-name">
                  <b>{BUCKET_LABELS[bucket.bucket]}</b>
                  <span className="faint mono" style={{ fontSize: 11 }}>
                    {bucket.allocationPct}% target · {bucket.openPositions} open
                  </span>
                </div>
                <div style={{ width: 130 }}>
                  <div className="bar">
                    <i style={{ width: `${Math.min(100, used)}%`, background: 'var(--cyan)' }} />
                  </div>
                  <div className="faint mono" style={{ fontSize: 10.5, marginTop: 4 }}>
                    {used.toFixed(0)}% deployed
                  </div>
                </div>
                <div className="num" style={{ width: 100 }}>{usd(bucket.allocatedUsd)}</div>
                <div className="num" style={{ width: 90 }}>{usd(bucket.availableUsd)}</div>
                <div className="num" style={{ width: 90 }}><Money value={pnl} /></div>
              </div>
            );
          })}
        </Card>
      </div>

      <div className="section grid k2">
        <Card title="Open positions">
          {positions.length === 0 ? (
            <Empty>Nothing is open. The agents only trade when everything lines up.</Empty>
          ) : (
            <div className="scroll-x">
              <table>
                <thead>
                  <tr>
                    <th>Token</th><th>Bucket</th>
                    <th className="num">Entry</th><th className="num">Mark</th><th className="num">P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((position) => (
                    <tr key={position.id}>
                      <td>
                        <b>{position.tokenSymbol || shorten(position.tokenAddress)}</b>
                        <div className="faint mono" style={{ fontSize: 10.5 }}>{ago(position.openedAt)}</div>
                      </td>
                      <td className="dim">{BUCKET_LABELS[position.bucket]}</td>
                      <td className="num dim">{price(position.avgEntryPriceUsd)}</td>
                      <td className="num">{price(position.markPriceUsd)}</td>
                      <td className="num">
                        <Money value={position.unrealizedPnlUsd} />
                        <div style={{ fontSize: 10.5 }}><Pct value={position.unrealizedPnlPct} /></div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Trading record">
          {!summary || summary.totalTrades === 0 ? (
            <Empty>No trades yet.</Empty>
          ) : (
            <div className="grid k2" style={{ gap: 10 }}>
              <Field label="Trades" value={String(summary.totalTrades)} />
              <Field
                label="Win rate"
                value={summary.winRate == null ? '—' : `${(summary.winRate * 100).toFixed(0)}%`}
              />
              <Field label="Realised" value={<Money value={summary.realizedPnlUsd} />} />
              <Field label="Fees paid" value={usd(summary.feesUsd)} />
              <Field
                label="Profit factor"
                value={summary.profitFactor == null ? '—' : summary.profitFactor.toFixed(2)}
              />
              <Field label="Closed" value={`${summary.closedWins}W / ${summary.closedLosses}L`} />
            </div>
          )}
        </Card>
      </div>

      {status && (
        <div className="section">
          <Card title="Data providers">
            <div className="row">
              {status.providers.map((provider) => (
                <span key={provider.role} className={`tag ${provider.configured ? 'ok' : ''}`}>
                  {provider.role}: {provider.configured ? provider.name : 'not configured'}
                </span>
              ))}
              <span className="tag">{status.tokensTracked} tokens tracked</span>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="stat-label">{label}</div>
      <div className="mono" style={{ fontSize: 16 }}>{value}</div>
    </div>
  );
}
