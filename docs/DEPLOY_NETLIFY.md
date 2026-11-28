# Deploying: console on Netlify, server on a container host

USF has two parts, and they run in different places:

| Part | What it is | Where it runs |
|---|---|---|
| Console | Landing page, system map, trading console (static files) | Netlify |
| Server | Agents, database, wallet signing, API keys | A container host with a disk: Railway, Fly.io, Render (paid, with a disk) or a VPS |

Netlify only serves static files. It can't run the agents, because they need
to keep running all the time, keep a database and sign transactions. So the
console on Netlify shows nothing until it's connected to a running server.

Your local setup doesn't change. `npm run dev` still serves everything on
http://127.0.0.1:8787 from your `.env`, with no token and nothing else to set.

## 1. Netlify (the console)

Already set up through `netlify.toml`:

- Build command: `npm -w @usf/dashboard run build && node scripts/build-netlify.mjs`
- Publish directory: `netlify-dist`

Don't add any keys to Netlify. The site doesn't need them.

## 2. The server (Docker)

The repo has a `Dockerfile`. On Railway, for example:

1. **New Project → Deploy from GitHub repo**, then pick this repo. Railway finds the `Dockerfile`.
2. **Add a volume** mounted at `/data`. The database and the encryption key for saved secrets live there. Without a volume, every redeploy starts empty.
3. **Variables** (only these two are needed on the host):
   ```
   API_TOKEN=<a long random string, 16+ characters>
   CORS_ORIGINS=https://solana-tarding-bot.netlify.app
   ```
   To generate a token: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
4. **Networking → Generate domain.** That gives you the server's address, for example `https://usf-server.up.railway.app`.

The container listens on `0.0.0.0`, and it won't start without `API_TOKEN`.
Without the token, anyone could change the keys or switch to live trading.

Other hosts work the same way: build the `Dockerfile`, mount a volume at
`/data`, set the two variables and expose port 8787.

## 3. Connect and add your keys from the browser

1. Open https://solana-tarding-bot.netlify.app/app/. It opens on **Setup & API keys**.
2. Under **Server connection**, enter the server address and the `API_TOKEN`, then click **Connect**. Both are kept in this browser only.
3. Under **API keys**, type the keys in, or click **Upload .env** to load your `.env` file. Check the values, then click **Save keys**.
   - The file is read in the browser. Only these keys are sent to your server: Helius, Solana RPC URL, RPC API key, LunarCrush, OpenRouter, OpenRouter model, and the wallet private key.
   - The server stores them encrypted and never sends them back. The page only shows whether each key is set and where it came from.
   - `PORT`, `DATABASE_URL`, `CORS_ORIGINS`, `API_TOKEN` and similar settings are ignored when they come from a browser. Set those on the host.
4. The agents use the new keys from their next run, with no restart needed. The bot runs in paper mode until you click **Go live**, and that needs a wallet key.

A key saved in the console overrides the same key in the server's own `.env`.
Click **clear** next to it to go back to the `.env` value.
