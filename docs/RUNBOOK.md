# Runbook

## Starting it

```bash
npm install
cp .env.example .env
npm run migrate
npm run dev
```

`npm run dev` runs the API with reload on 8787 and the dashboard's dev server
on 5173. For a single process serving everything, use `npm run build && npm start`.

## Checking it is healthy

```bash
curl http://127.0.0.1:8787/api/status | jq
```

The important fields:

- `mode` — what it is *actually* doing. Compare against `configuredMode`.
- `liveReady` and `liveBlockers` — exactly what is stopping live trading.
- `providers[]` — which are configured. Add `?probe=true` to also test reachability.
- `scheduler[]` — last run, next run, and `skippedCount` per job.

## "Nothing is trading"

This is usually correct behaviour. Work down the list:

1. **Is the kill switch on?** `status.killSwitch`.
2. **Is Helius configured?** Without it the security gate fails closed and
   refuses everything. This is the most common cause.
3. **Check the decision log.** Filter by `security` and by `risk`. Every
   refusal is there with its reason.
4. **Look at the agent panel.** High `rejected` counts with zero signals means
   the screens are doing their job. Most cycles produce nothing.
5. **Daily loss limit.** Once breached, trading halts until the next UTC day.
6. **Thresholds.** `minScore` and `minConfidence` are deliberately strict.
   Lower them in Settings if you want more activity, and expect worse trades.

## "An agent keeps failing"

The agent panel shows `lastError`. A failing agent is contained: it reports an
empty run rather than taking the scheduler or the other agents down. Common
causes are a provider rate limit or a network blip, both of which resolve on
the next cycle.

## "Runs are being skipped"

`skippedCount` rising means a scan is taking longer than its interval. The
scheduler refuses to overlap a job with itself, so it skips rather than queues:
a queue of stale scans is worse than a missed one. Either raise `intervalSec`
or lower `maxTokensPerScan`.

## Going live

1. Set all three in `.env`: `TRADING_MODE=live`,
   `LIVE_TRADING_CONFIRMED=I_UNDERSTAND_LIVE_TRADING_RISK`, and
   `WALLET_PRIVATE_KEY`.
2. Restart.
3. `curl .../api/status` and confirm `liveReady: true` with an empty
   `liveBlockers`.
4. Switch the mode in Settings.
5. Start small. Lower `maxPositionUsd` for the first day.

If `liveBlockers` is not empty, the system stays on paper and tells you which
switch is missing.

## Something is going wrong right now

- **Kill switch** stops all new positions immediately. It does not sell.
- **Close all** exits every position at the current mark. Exits are never
  blocked by a risk limit or the kill switch.

Both are in the console header and both are also API routes.

## A live trade did not confirm

Check `GET /api/transactions`. Every submission is recorded with its status:
`submitted`, `confirmed`, `failed` or `timeout`.

A `timeout` is deliberately **not** retried, because the original transaction
may still land and a second send could buy the same thing twice. No position is
opened for an unconfirmed transaction, so if the first one does land, the
position will be missing from the books. Reconcile by checking the signature on
a block explorer.

## The database

SQLite at `data/usf.db`. To reset paper trading completely:

```bash
rm -rf data/ && npm run migrate
```

The decision log self-prunes after 30 days and the token cache after 14, so a
long run does not grow without bound.

## Tests

```bash
npm test
```

98 tests covering scoring, security rules and the gate, risk limits, bucket
maths, paper execution, the live abstraction, the scheduler's overlap lock,
trader scoring, config validation, and the full pipeline from discovery to a
booked trade. They run against an in-memory database with static providers, so
they need no network and no keys.
