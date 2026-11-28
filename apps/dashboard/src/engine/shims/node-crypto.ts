// The server only needs randomUUID outside the files the engine replaces.
export function randomUUID(): string { return globalThis.crypto.randomUUID(); }
export default { randomUUID };
