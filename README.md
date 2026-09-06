# USF Solana Trading Bot

A multi-agent trading platform for Solana. Six independent agents discover,
score and screen tokens; a central engine turns their signals into trades; and
any one of the gates along the way can stop a trade the others liked.

It defaults to paper trading and stays there until you deliberately switch it
over with two separate, independent switches.

```
Agent → Signal Engine → Security → Risk Manager → Portfolio → Execution → Database
```

Agents produce signals. They cannot execute, cannot reach the wallet, and
cannot move value. That separation is the whole point of the architecture.

---

## Quick start

```bash
git clone https://github.com/ahmadabuadas2025/usf-solona-trading-bot.git
cd usf-solona-trading-bot

npm install
cp .env.example .env      # then fill it in, see below
npm run migrate
npm run build
npm start
```

Then open:

| Page | Address |
|---|---|
| Landing page | http://127.0.0.1:8787/ |
| Trading console | http://127.0.0.1:8787/app/ |
| API | http://127.0.0.1:8787/api/status |

For development with hot reload on both the server and the dashboard:

```bash
npm run dev
```

Requires Node 20.11 or newer.

---

## Your API keys

Everything goes in `.env`, which git ignores. Nothing in that file is ever
written to the database, returned by the API, printed in a log, or shown on
screen.

**You need to paste these in yourself.** Open `.env` and fill in:

```bash
HELIUS_API_KEY=            # your Helius key
LUNARCRUSH_API_KEY=        # your LunarCrush key
OPENROUTER_API_KEY=        # your OpenRouter key
SOLANA_RPC_URL=https://solana-mainnet.gateway.tatum.io
SOLANA_RPC_API_KEY=        # Tatum wants its key in a header, so put it here
```

`docs/API_KEYS.md` explains what each one does, what breaks without it, and
which are optional. The short version:

| Key | Needed for | Without it |
|---|---|---|
| Helius | Contract checks, holder distribution, wallet tracking | The security gate fails closed and refuses every trade. Copy trading cannot see any wallets. |
| LunarCrush | Social and sentiment scores | Those two dimensions score neutral and are marked as having no data. |
| OpenRouter | Plain-language trade summaries | Decisions still get their full deterministic explanation. |
| DexScreener | Prices, liquidity, volume | Needs no key. |
| Jupiter | Quotes, routing, live swaps | Needs no key. |

If you pasted a key into a chat window or anywhere else public, rotate it.

### The wallet

Paper trading never touches a wallet and never reads `WALLET_PRIVATE_KEY`.

For live trading, put your base58 secret key (the string Phantom exports) in
`WALLET_PRIVATE_KEY`. It is decoded once, held in memory, and used only to
sign. It is never persisted or logged.

---

## Going live

Live trading needs **two independent switches**, on purpose. Either one alone
keeps the system on paper, so neither a stray config edit nor a stray
environment variable can start spending real money by itself.

1. In `.env`:
   ```bash
   TRADING_MODE=live
   LIVE_TRADING_CONFIRMED=I_UNDERSTAND_LIVE_TRADING_RISK
   WALLET_PRIVATE_KEY=your_base58_key
   ```
2. In the console, Settings, switch the mode to live.

`GET /api/status` reports `liveReady` and lists exactly what is still blocking
it. If anything is missing, the system runs on paper and says so rather than
failing quietly.

A live trade is not reported as filled until the transaction is confirmed on
chain. A submitted-but-unconfirmed send opens no position.

---

## The four buckets

The wallet is one wallet. It is divided into four logical budgets that cannot
borrow from each other.

| Bucket | Default | Fed by |
|---|---|---|
| Copy Trading | 30% | Copy Trade Agent |
| Hot Trading | 30% | Hot Trade Agent, every 5 minutes |
| Hidden Gems | 25% | Hidden Gem Agent |
| Low Market Cap | 15% | Small Market Cap Agent |

Change the split in the console. It refuses anything that does not total 100,
and only uninvested cash is redistributed: open positions keep the bucket they
were opened in, because rebalancing them would mean selling into the market on
a settings change.

---

## The agents

| # | Agent | What it does |
|---|---|---|
| 1 | Copy Trade | Tracks wallets, rates them on win rate, average return, drawdown and consistency, and flags timing that looks automated. |
| 2 | Hidden Gem | Small caps with growing holders and growing volume that the market has not repriced. Explains every pick. |
| 3 | Hot Trade | Runs every 5 minutes. Volume spikes measured against the token's own baseline. Refuses to chase. |
| 4 | Small Market Cap | The strictest. Will not trade a token whose holder distribution it cannot see. |
| 5 | Token Security | The hard gate. Holds the blacklist. Has a veto. |
| 6 | Social Intelligence | Mentions, sentiment, trend, source quality and a spam score to stop bought hype reading as demand. |

The five-minute interval starts a *scan*, not a trade. Most cycles produce
nothing, and that is the system working correctly.

---

## Safety

- **Paper by default**, and live needs both switches above.
- **Security is a gate, not a score.** A critical contract flag is refused no
  matter how good the rest of the numbers look.
- **Fails closed.** No security provider reachable means no trade, not an
  assumption of safety.
- **The risk manager can veto anything** from any agent, and shrinks an
  oversized trade rather than refusing it.
- **Kill switch** stops new positions instantly. It deliberately does not
  force-sell: a panic button that dumps into a thin market can cost more than
  the thing it was pressed for.
- **Exits are never blocked** by any risk limit or the kill switch.
- **Duplicate protection and rate limiting** per agent.
- **Secrets never leave the environment.** The API reports which providers are
  configured, never their values.

---

## Commands

```bash
npm run dev          # server and dashboard, both with reload
npm run build        # build both
npm start            # run the built server
npm test             # the whole test suite
npm run typecheck    # types across both packages
npm run migrate      # apply database migrations
```

---

## The landing page

`site/` is a scroll-scrubbed cinematic page, plain HTML and CSS and vanilla
JavaScript with no build step. The server serves it at `/`.

The hero video is not in git, because it is several megabytes of binary that
every clone would carry forever. To fetch and encode it:

```bash
./site/fetch-assets.sh
```

The page is complete and correct without it: it falls back to a designed still
hero, which is also what phones and reduced-motion visitors get by design.

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — the layers and why they are separated
- [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) — every tunable parameter
- [`docs/API_KEYS.md`](docs/API_KEYS.md) — what each provider does
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — running it, and what to do when something misbehaves

---

## A word about risk

This is a personal research project, not financial advice and not an
invitation to invest. Automated trading can lose money quickly, and small-cap
crypto tokens can lose all of it. The defaults are conservative and the mode is
paper for a reason. Run it on paper until you understand exactly what it does.

MIT licensed.
