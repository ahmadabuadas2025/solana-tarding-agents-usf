// Assembles the static Netlify site: the landing page at / and the built
// console at /app/, the same layout the API server serves locally.
// Only static files are published. The server, database and .env never are.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'netlify-dist');
const dashboard = resolve(root, 'apps', 'dashboard', 'dist');

if (!existsSync(resolve(dashboard, 'index.html'))) {
  console.error('Console not built. Run `npm -w @usf/dashboard run build` first.');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(resolve(root, 'site'), out, {
  recursive: true,
  filter: (src) => !src.endsWith('README.md'),
});
cpSync(dashboard, resolve(out, 'app'), { recursive: true });
console.log(`Netlify site assembled in ${out}`);
