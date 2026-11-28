// Browser stand-in for node:fs. The engine never touches a disk: the
// database lives in IndexedDB and secrets in the database itself.
export function existsSync(): boolean { return false; }
export function readFileSync(): never { throw new Error('No filesystem in the browser.'); }
export function readdirSync(): string[] { return []; }
export function mkdirSync(): void {}
export function writeFileSync(): void {}
export function chmodSync(): void {}
export default { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, chmodSync };
