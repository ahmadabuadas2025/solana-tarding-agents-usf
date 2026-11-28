# The USF trading server: agents, API, database. This is the part Netlify
# cannot run (it must stay up, keep state and sign transactions). Deploy it
# to any container host with a persistent volume: Railway, Fly.io, Render
# (paid, with a disk) or a VPS. See docs/DEPLOY_NETLIFY.md.
FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# HOST=0.0.0.0 makes the server reachable, so it will not start without an
# API_TOKEN: set API_TOKEN and CORS_ORIGINS in the host's dashboard.
# Every other key can be entered from the console (Setup & API keys).
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATABASE_URL=file:/data/usf.db

# The database and the encryption key for saved secrets live here. Mount a
# persistent volume, or every restart starts from an empty book.
VOLUME ["/data"]
EXPOSE 8787
CMD ["npm", "start"]
