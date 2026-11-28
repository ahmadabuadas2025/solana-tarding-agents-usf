export function fileURLToPath(url: string | URL): string { return new URL(String(url), 'file:///').pathname; }
export default { fileURLToPath };
