import { useEffect, useRef, useState } from 'react';
import { api, type KeyStatus } from '../api';
import { Card } from '../ui';
import { runsInBrowser } from '../connection';

/**
 * The server's API keys, typed in or loaded from a `.env` file.
 *
 * The file is parsed here in the browser and only the recognised keys are
 * sent to your own server, which stores them encrypted. Nothing is kept in
 * the browser and nothing is ever read back: the server only says which keys
 * are set and whether they came from here or from its own `.env`.
 */

const KNOWN_KEYS = [
  'HELIUS_API_KEY', 'SOLANA_RPC_URL', 'SOLANA_RPC_API_KEY', 'LUNARCRUSH_API_KEY',
  'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'WALLET_PRIVATE_KEY',
];

const HOST_ONLY = new Set(['PORT', 'DATABASE_URL', 'CORS_ORIGINS', 'API_TOKEN', 'NODE_ENV', 'LOG_LEVEL', 'TRADING_MODE']);

/** Parse KEY=VALUE lines. Handles comments, `export`, and single or double quotes. */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!;
    const quoted = /^(['"])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2]!;
    else value = value.replace(/\s+#.*$/, '').trim();
    out[key] = value;
  }
  return out;
}

export function KeysCard({ onSaved }: { onSaved: (message: string) => void }) {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [walletSet, setWalletSet] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const res = await api.keys();
      setKeys(res.keys);
      setWalletSet(Boolean(res.wallet?.address));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the keys.');
    }
  };
  useEffect(() => void load(), []);

  const onFile = async (file: File) => {
    const parsed = parseDotenv(await file.text());
    // Fixed list, so a file can be read before any server has answered.
    const known = new Set<string>([...KNOWN_KEYS, ...(keys ?? []).map((k) => k.name)]);
    const next: Record<string, string> = { ...draft };
    const used: string[] = [];
    const skipped: string[] = [];
    for (const [k, v] of Object.entries(parsed)) {
      if (known.has(k)) {
        if (v) {
          next[k] = v;
          used.push(k);
        }
      } else if (v) {
        skipped.push(k);
      }
    }
    setDraft(next);
    const hostOnly = skipped.filter((k) => HOST_ONLY.has(k));
    setFileNote(
      `Loaded ${used.length} key${used.length === 1 ? '' : 's'} from ${file.name}. Review and press Save.` +
        (hostOnly.length ? ` Skipped ${hostOnly.join(', ')}: ${runsInBrowser() ? 'not used by the hosted app' : 'set those where the server runs'}.` : '') +
        (skipped.length > hostOnly.length ? ` Unrecognised: ${skipped.filter((k) => !HOST_ONLY.has(k)).join(', ')}.` : ''),
    );
    if (fileInput.current) fileInput.current.value = '';
  };

  const save = async () => {
    const values = Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim() !== ''));
    if (Object.keys(values).length === 0) return;
    setBusy(true);
    try {
      const res = await api.saveKeys(values);
      setKeys(res.keys);
      setWalletSet(Boolean(res.wallet?.address));
      setDraft({});
      setFileNote(null);
      setError(null);
      onSaved(
        `Saved ${[...res.saved, ...(res.walletAddress ? ['wallet key'] : [])].join(', ')}. ` +
          'The agents use them from their next run.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Those keys were not accepted.');
    } finally {
      setBusy(false);
    }
  };

  const clear = async (name: string) => {
    setBusy(true);
    try {
      const res = await api.saveKeys({ [name]: '' });
      setKeys(res.keys);
      onSaved(`${name} cleared from the console.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear that key.');
    } finally {
      setBusy(false);
    }
  };

  const pending = Object.values(draft).some((v) => v.trim() !== '');

  return (
    <Card
      title="API keys"
      action={
        <div className="row">
          <input
            ref={fileInput}
            type="file"
            accept=".env,.txt,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
            }}
          />
          <button className="btn ghost" onClick={() => fileInput.current?.click()}>Upload .env</button>
        </div>
      }
    >
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        {runsInBrowser() ? (
          <>
            Enter the keys the agents need, or upload your <code>.env</code> file. They stay in this
            browser and are only sent to the services they belong to (Helius, OpenRouter, and so on).
            They are never shown again here. Paper trading needs no wallet key.
          </>
        ) : (
          <>
            Enter the keys the agents need, or upload your <code>.env</code> file. They are sent to your
            server, stored encrypted, and never shown again. A key saved here overrides the same key in
            the server's own <code>.env</code>; clear it to go back to that.
          </>
        )}
      </p>
      {error && <div className="banner bad" style={{ marginBottom: 12 }}>{error}</div>}
      {fileNote && <div className="banner warn" style={{ marginBottom: 12 }}>{fileNote}</div>}
      {!keys ? (
        <p className="faint">Starting the engine…</p>
      ) : (
        <>
          <div className="grid k2" style={{ gap: 12 }}>
            {keys.map((k) => (
              <label className="field" key={k.name}>
                <span title={k.hint}>
                  {k.label}{' '}
                  <span className={`tag ${k.source ? 'ok' : ''}`} style={{ marginLeft: 6 }}>
                    {k.source === 'console' ? 'set' : k.source === 'env' ? 'from server .env' : 'not set'}
                  </span>
                  {k.source === 'console' && (
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ marginLeft: 6, padding: '0 8px' }}
                      disabled={busy}
                      onClick={(e) => { e.preventDefault(); void clear(k.name); }}
                    >
                      clear
                    </button>
                  )}
                </span>
                <input
                  type={k.secret && !reveal ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={k.source ? 'Leave empty to keep the current value' : k.hint}
                  value={draft[k.name] ?? ''}
                  onChange={(e) => setDraft({ ...draft, [k.name]: e.target.value })}
                />
              </label>
            ))}
            <label className="field">
              <span title="Only needed for live trading. Paper trading runs without it.">
                Wallet private key{' '}
                <span className={`tag ${walletSet ? 'ok' : ''}`} style={{ marginLeft: 6 }}>
                  {walletSet ? 'set' : 'not set (paper only)'}
                </span>
              </span>
              <input
                type={reveal ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                placeholder="Base58 private key, for live trading only"
                value={draft.WALLET_PRIVATE_KEY ?? ''}
                onChange={(e) => setDraft({ ...draft, WALLET_PRIVATE_KEY: e.target.value })}
              />
            </label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={busy || !pending} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save keys'}
            </button>
            <button className="btn ghost" type="button" onClick={() => setReveal(!reveal)}>
              {reveal ? 'Hide values' : 'Show values'}
            </button>
            {pending && (
              <button className="btn ghost" onClick={() => { setDraft({}); setFileNote(null); }}>
                Discard
              </button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
