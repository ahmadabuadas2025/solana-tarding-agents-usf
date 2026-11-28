import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replace(/\\/g, '/');

/**
 * The in-browser engine (src/engine) bundles the server's own code. A handful
 * of server files touch Node directly (disk, native SQLite, pino, node:crypto);
 * this swaps exactly those for browser versions, only inside this bundle.
 * The server itself, and `npm run dev` locally, are untouched.
 */
const REPLACE: Record<string, string> = {
  [here('../server/src/db/client.ts')]: here('src/engine/db-client.ts'),
  [here('../server/src/db/migrate.ts')]: here('src/engine/migrate.ts'),
  [here('../server/src/wallet/key-store.ts')]: here('src/engine/key-store.ts'),
  [here('../server/src/observability/logger.ts')]: here('src/engine/logger.ts'),
  [here('../server/src/core/version.ts')]: here('src/engine/version.ts'),
};

function browserEngine(): Plugin {
  return {
    name: 'usf-browser-engine',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source === 'virtual:usf-engine') return here('src/engine/boot.ts');
      if (!importer || !importer.replace(/\\/g, '/').includes('/apps/server/src/')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const id = resolved.id.replace(/\\/g, '/').split('?')[0]!;
      return REPLACE[id] ?? null;
    },
  };
}

export default defineConfig({
  plugins: [browserEngine(), react()],
  // Served from /app/ by the API server, and from /app/ on Netlify.
  base: '/app/',
  resolve: {
    alias: [
      // The engine must use the server's own drizzle copy, the one its schema
      // is built with. Exact matches only, so subpaths resolve normally.
      { find: /^drizzle-orm$/, replacement: here('../server/node_modules/drizzle-orm/index.js') },
      { find: /^drizzle-orm\/sql-js$/, replacement: here('../server/node_modules/drizzle-orm/sql-js/index.js') },
      { find: /^node:fs$/, replacement: here('src/engine/shims/node-fs.ts') },
      { find: /^node:path$/, replacement: here('src/engine/shims/node-path.ts') },
      { find: /^node:url$/, replacement: here('src/engine/shims/node-url.ts') },
      { find: /^node:crypto$/, replacement: here('src/engine/shims/node-crypto.ts') },
      { find: /^dotenv$/, replacement: here('src/engine/shims/dotenv.ts') },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
