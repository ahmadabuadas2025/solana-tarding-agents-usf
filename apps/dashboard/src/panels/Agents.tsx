import { AGENT_LABELS, BUCKET_LABELS, type AgentRow } from '../api';
import { Card, Empty, Score, ago, duration } from '../ui';

export function Agents({
  agents, onRun, busy,
}: { agents: AgentRow[]; onRun: (id: string) => void; busy: string | null }) {
  if (agents.length === 0) return <Empty>Loading agents…</Empty>;

  return (
    <div className="grid k2">
      {agents.map((agent) => (
        <Card
          key={agent.id}
          title={AGENT_LABELS[agent.id] ?? agent.id}
          action={
            <span
              className={`tag ${agent.degraded ? 'bad' : agent.running ? 'warn' : agent.enabled ? 'ok' : ''}`}
            >
              {agent.degraded ? 'degraded' : agent.running ? 'scanning' : agent.enabled ? 'armed' : 'off'}
            </span>
          }
        >
          <div className="faint mono" style={{ fontSize: 11, marginBottom: 12 }}>
            {agent.bucket ? BUCKET_LABELS[agent.bucket] : 'No bucket, feeds the other agents'}
            {' · every '}{duration(agent.intervalSec * 1000)}
          </div>

          {agent.degraded && (
            <div className="banner bad" style={{ marginBottom: 10 }}>
              {agent.degradedReason}
            </div>
          )}

          <div className="grid k2" style={{ gap: 10, marginBottom: 12 }}>
            <Metric label="Last run" value={ago(agent.lastRunAt)} />
            <Metric
              label="Next run"
              value={agent.enabled ? (agent.nextRunAt ? ago(agent.nextRunAt) : 'soon') : 'paused'}
            />
            <Metric label="Tokens scanned" value={agent.tokensScanned.toLocaleString()} />
            <Metric label="Signals" value={agent.signalsGenerated.toLocaleString()} />
            <Metric label="Filtered out" value={agent.rejected.toLocaleString()} />
            <Metric
              label="Average score"
              value={agent.avgScore == null ? '—' : <Score value={agent.avgScore} />}
            />
          </div>

          {agent.lastError && (
            <div className="banner bad" style={{ marginBottom: 10 }}>
              Last run failed: {agent.lastError}
            </div>
          )}
          {agent.skippedRuns > 0 && (
            <div className="faint mono" style={{ fontSize: 11, marginBottom: 10 }}>
              {agent.skippedRuns} scheduled run{agent.skippedRuns === 1 ? '' : 's'} skipped because the
              previous one was still going.
            </div>
          )}

          <button
            className="btn"
            onClick={() => onRun(agent.id)}
            disabled={agent.running || busy === agent.id}
          >
            {busy === agent.id ? 'Scanning…' : 'Scan now'}
          </button>
        </Card>
      ))}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="stat-label">{label}</div>
      <div className="mono">{value}</div>
    </div>
  );
}
