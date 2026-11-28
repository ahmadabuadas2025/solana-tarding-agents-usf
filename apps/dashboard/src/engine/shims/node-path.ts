// Just enough of node:path for module-level path arithmetic that is never used.
const norm = (p: string) => p.replace(/\/+/g, '/');
export function dirname(p: string): string { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : '/'; }
export function join(...parts: string[]): string { return norm(parts.join('/')); }
export function resolve(...parts: string[]): string { return norm('/' + parts.join('/')); }
export default { dirname, join, resolve };
