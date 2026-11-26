# Deploying the console to Netlify

Netlify hosts the **static** parts: the landing page (`/`), the system map
(`/system.html`) and the console UI (`/app/`). The trading server (agents,
SQLite, wallet, API keys) needs to run all the time and hold state, so it stays
on your own machine or a VPS. Nothing secret is built into the Netlify site.

Your local setup does not change. `npm run dev` still serves everything on
http://127.0.0.1:8787, with no token and no extra configuration.

## 1. Netlify site

1. In Netlify, choose **Add new site → Import from Git** and pick this repository.
2. Netlify reads the settings from `netlify.toml`:
   - Build command: `npm -w @usf/dashboard run build && node scripts/build-netlify.mjs`
   - Publish directory: `netlify-dist`
3. Do **not** add API keys or a wallet key as Netlify environment variables. The site doesn't need them.

To check the build locally, run `npm -w @usf/dashboard run build && node scripts/build-netlify.mjs`, then `npx http-server netlify-dist`.

## 2. Make your server reachable (optional)

The hosted console shows nothing until it can reach a running USF server. If
you want that:

1. Put the server behind HTTPS. A Cloudflare Tunnel, ngrok, or a VPS with Caddy all work.
2. Add these lines to the server's `.env` (not to Netlify):
   ```bash
   CORS_ORIGINS=https://your-site.netlify.app
   API_TOKEN=<a long random string>   # node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
3. Restart the server.

Without `API_TOKEN`, anyone who finds the URL can control the bot. The server
logs a warning if `CORS_ORIGINS` is set and the token isn't.

## 3. Connect from the browser

Open `https://your-site.netlify.app/app/` and go to **Server connection**.
Enter the server URL and the token, then click **Connect**. Both are saved in
that browser's localStorage only. Use **Reset** to forget them.

API keys stay in the server's `.env`. A wallet private key can be pasted under
**Settings → Trading wallet**. It travels over HTTPS to your server, where it
is stored encrypted.
