// There is no .env on a static site. Keys come from the Setup tab instead.
export function config(): { parsed: Record<string, string> } { return { parsed: {} }; }
export default { config };
