# The hosted app on Netlify

https://solana-tarding-bot.netlify.app/app/ is the full app: the console
and the trading engine. There is no server to run or connect to. The engine
(agents, scheduler, risk, paper and live execution) runs inside the browser
tab, from the same server code that `npm run dev` runs locally.

## Using it

1. Open the site. The first visit opens **Setup & API keys**.
2. Type the keys in, or click **Upload .env** and pick your `.env` file. Check the values, then click **Save keys**.
   - The file is read in the browser. Only these keys are used: Helius, Solana RPC URL, RPC API key, LunarCrush, OpenRouter, OpenRouter model, and the wallet private key.
   - `PORT`, `NODE_ENV`, `DATABASE_URL` and similar settings are skipped, because the hosted app doesn't use them.
3. The agents start on their normal schedule. The bot runs in paper mode with $10,000 of simulated cash until you click **Go live**, and that needs a wallet key.

## Things to know

- **Keep the tab open.** The agents only run while the page is open. If you close it, they pause. When you open it again, they continue from where they stopped. Browsers slow down timers in background tabs, so a scan can run a little late while the tab is hidden.
- **Everything stays in this browser.** Keys, trades, positions and settings are saved in this browser's storage (IndexedDB). They aren't shared with other devices or other browsers. Clearing the site data in your browser wipes them.
- **Keys only go to their own services.** Each key is sent only to its provider (Helius, OpenRouter and so on), straight from the browser. Netlify never receives them.
- **Wallet key.** For live trading, the private key is stored in this browser. Use a dedicated trading wallet with only the funds you intend to trade.
- **News feeds.** The crypto news feeds don't allow requests from other websites, so Netlify fetches them for the page (see the `/feeds/*` rules in `netlify.toml`).

## How it's built

- **Two modes, chosen automatically.** `apps/dashboard/src/engine/` holds the in-browser engine. The console uses it whenever it isn't served by the local server. Add `?engine=browser` to the address to force it, for example when testing.
- **Server code reused.** The engine bundles the server's own code. At build time, `vite.config.ts` swaps the few Node-only files for browser versions:
  - SQLite → sql.js (WebAssembly), saved to IndexedDB
  - the file-based secret store → a table in that database
  - pino → the browser console and the Activity feed
- **Same routes, no HTTP.** The server's route files answer the console's requests inside the page, through a small router.
- **Netlify settings.** The build comes from `netlify.toml`: the build command is `npm -w @usf/dashboard run build && node scripts/build-netlify.mjs`, and the publish directory is `netlify-dist`. Don't set any keys in Netlify.

## Running it on a server instead (optional)

To keep the agents running 24/7 without a browser open, use the `Dockerfile`:

1. Deploy it to Railway, Fly.io or a VPS.
2. Mount a volume at `/data`.
3. Set `API_TOKEN` and `CORS_ORIGINS`.
4. Enter the keys in that server's console.

Your local `npm run dev` doesn't change in either case.
