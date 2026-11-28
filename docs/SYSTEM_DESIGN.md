# USF: Multi-Agent Solana Trading Platform, System Design

## Summary

USF is a self-hosted trading platform for Solana tokens. Five strategy agents
scan the market on their own schedules. A sixth agent, Security, has a veto
over all of them. Agents can only emit **signals**. A single pipeline turns a
signal into a trade, and every stage of that pipeline can stop it: security,
risk, portfolio cash, then execution. The platform runs in **paper mode** by
default and moves to live trading only when a wallet key is saved and live
mode is switched on.

**Stack:** TypeScript · Node.js · Fastify · SQLite (Drizzle ORM) · Zod · React + Vite · Solana web3.js · Jupiter · Helius · DexScreener · OpenRouter LLM · Vitest · Netlify (static UI)

## Design goals

| Goal | How it is met |
|---|---|
| Strategies can't spend money | Agents never import the wallet, DEX or executor. Their only output is a `TradeSignal[]` |
| Safe by default | Paper mode by default. Live needs a stored key and an explicit mode switch. There is a global kill switch |
| Every decision is explainable | Each score keeps its weighted components, a plain sentence for each, and a `dataCoverage` ratio. Every rejection is written to an event log with the numbers behind it |
| Vendor independence | Every outside service sits behind an interface. A missing API key wires in a null provider rather than leaving something undefined |
| Testable without a network | `app.ts` builds every dependency in one place, so tests run on a fake clock, an in-memory DB and static providers |
| Secrets never leak | Keys stay in `.env` or in an AES-256-GCM encrypted store. The API reports only whether a key is present. Logs are redacted |

## High-level architecture

```
 ┌───────────────────────────── Browser ─────────────────────────────┐
 │  Landing page · System map · Trading console (React SPA)         │
 │  local: served by the server   ·   cloud: static on Netlify      │
 └───────────────┬───────────────────────────────────────────────────┘
                 │ REST /api (polling, 8s) · optional Bearer token
 ┌───────────────▼──────────────── USF server (Node/Fastify) ────────┐
 │  Scheduler ──► Agents ──► Signal Engine ──► Security ──► Risk     │
 │                                  │             │          │       │
 │                                  ▼             ▼          ▼       │
 │                             LLM explainer   Portfolio ──► Execution│
 │                                              (buckets)   paper|live│
 │  Config service (Zod, hot reload) · Event log · Secret store      │
 └──────┬───────────────────────┬──────────────────────┬────────────┘
        │                       │                      │
   SQLite (21 tables)    Provider layer         Solana mainnet
                         DexScreener · Helius    Jupiter swap → sign
                         LunarCrush/news · RPC   → send → confirm
                         OpenRouter
```

## Components

### Agents (strategy layer)

| Agent | Cadence | What it looks for |
|---|---|---|
| Copy Trade | 2 min | Fresh buys by scored "smart money" wallets. A daily job auto-discovers up to 5 wallets to follow from on-chain swap history |
| Hot Trade | 3 min | Momentum and volume breakouts on liquid pairs |
| Hidden Gem | 15 min | Under-noticed tokens with healthy fundamentals and holder growth |
| Small Market Cap | 30 min | Early, low-cap tokens with strict liquidity floors |
| Social | 15 min | Social and news sentiment, published as a score other agents use. It never trades |
| Security | each signal | Contract and holder risk rules, a blacklist and a whitelist. A hard gate, not a score |
| Review | daily | Reads the last 1, 3 or 7 days of closed trades. Explains each strategy, names the biggest win and loss, and auto-tunes stops, targets, entry score and size within fixed limits. Every change can be reverted. It never trades |

Each strategy agent scores candidates with a **weighted engine over 10
dimensions**: security, liquidity, momentum, volume, smart money, holder
growth, social, sentiment, market cap and trader quality. Each agent sets its
own weights. Confidence takes data coverage into account, so a perfect score
built on half the data can't beat a good score built on all of it.

### Decision pipeline

1. **Signal Engine.** Saves every signal and passes only BUYs further. It re-runs the security check itself, because it doesn't trust that the agent asked. The LLM can rephrase the reason in plain English, but it has no say in the decision.
2. **Security gate.** Applies a minimum security score. It also has three ways to reject a signal, and no score can override them: blacklisted, a flag at or above the reject severity, or no security provider reachable while fail-closed is on. A whitelist can soften a rules-based rejection but never a critical flag.
3. **Risk Manager.** Can veto a trade or shrink it. Checks position size, per-token and total exposure (measured at cost basis, never at mark), daily-loss limit, cooldowns and the kill switch.
4. **Portfolio.** Capital is split into four buckets: copy, hot, hidden gems and low cap. Each has its own cash, so one strategy can't starve another.
5. **Execution.** One interface with two implementations. *Paper* simulates fills with slippage. *Live* gets a Jupiter quote, builds the swap, signs it locally, sends it and waits for on-chain **confirmation** before booking anything.

Every stage that stops a trade writes a row to `system_events`. The console's
decision log reads from that table.

### Background jobs

A scheduler runs interval jobs with overlap locks. Besides the agents it runs
**mark-to-market**, which enforces stop-loss, take-profit, trailing stops and
copy-trade "leader exited" signals. It also runs **daily wallet discovery** and
**housekeeping**, which prunes old events and runs and drops implausible token
rows.

## Data model (SQLite via Drizzle, 21 tables)

- **Market:** `tokens`, `token_scores`, `security_checks`, `social_signals`, `token_lists`
- **Traders:** `traders`, `trader_scores`, `trader_trades`
- **Trading:** `signals`, `positions`, `trades`, `transactions`
- **Portfolio:** `portfolio_buckets`, `pnl_snapshots`, `wallets`
- **Operations:** `agent_runs`, `system_events`, `settings`, `settings_history`, `secrets`, `users`

USD amounts are rounded to cents at every write, so long paper runs don't
drift from repeated float maths. Every timestamp comes from one `Clock`
interface, which lets tests control time.

## Configuration

All tunable behaviour lives in one JSON document validated by Zod and stored in
the `settings` table. That covers agent intervals and weights, risk limits,
allocations, security severities and followed wallets. The console edits it
through `PATCH /config` with a deep merge, and the change applies on the next
tick with no restart. Every change is recorded in `settings_history`.

## Security and secrets

- API keys (Helius, LunarCrush, OpenRouter, RPC) are read from `.env` and never appear in an API response, the DB settings or a log line.
- A wallet private key pasted into the console is checked by deriving its keypair first, then stored **AES-256-GCM encrypted**. The master key sits in a separate `0600` file, so a copied database holds no usable key. No endpoint ever returns the key.
- CORS allows only localhost by default. If the server is exposed, an optional `API_TOKEN` makes every request carry a bearer token. The token is compared using hashes in constant time.
- The hosted UI contains no secrets. The server address and token are typed in by the user and kept in that browser only.

## Deployment

| Piece | Where it runs |
|---|---|
| Landing page, system map, console UI | Netlify (static, CDN) or the server itself |
| Trading server, agents, DB, wallet | The user's own machine or VPS (long-running Node process) |

The trading server needs to keep running, hold state and sign transactions
with a private key, so it isn't a fit for serverless functions. Netlify serves
only static files. The console connects to the user's own server, and keys
never leave that server.

## Engineering highlights

- A clear separation of duties: the agents that decide what to trade can't move money.
- A fail-closed security gate that no score can override.
- Paper and live trading share one pipeline. Live trades are booked only after on-chain confirmation.
- Scores you can explain, with weighted parts and a data-coverage measure.
- Pluggable providers. Swapping a data vendor means one new file.
- 132 automated tests run without a network, using a fake clock and an in-memory DB.
- Config changes from the UI apply live, with an audit history.
- Built with API costs in mind. For example, the copy-trade design runs a 1-credit signature check before a 100-credit history fetch.
