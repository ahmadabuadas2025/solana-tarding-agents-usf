import { useState } from 'react';
import { Card } from '../ui';
import { KeysCard } from './Keys';
import { apiBase, apiToken, clearConnection, saveConnection, savedServerUrl } from '../connection';

/**
 * Server connection. Only needed when the console is hosted somewhere other
 * than the API server (Netlify, for example). Locally both fields stay empty
 * and the console talks to its own origin, exactly as before.
 */
export function Connection({ onSaved, onNotice }: { onSaved: () => void; onNotice: (m: string) => void }) {
  const [url, setUrl] = useState(savedServerUrl());
  const [token, setToken] = useState(apiToken());
  const [reveal, setReveal] = useState(false);

  const save = () => {
    saveConnection(url, token);
    onSaved();
  };
  const reset = () => {
    clearConnection();
    setUrl('');
    setToken('');
    onSaved();
  };

  return (
    <>
    <Card title="Server connection" action={<span className="tag">{apiBase()}</span>}>
      <p className="dim" style={{ marginTop: 0, fontSize: 13 }}>
        This console is only the screen. The agents, the database and your keys live on the USF
        server you run yourself. Enter that server's address and, if it sets <code>API_TOKEN</code>,
        the token. Both are kept in this browser only and are never part of the deployed site.
        Leave the address empty when the console is served by the server itself.
      </p>
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
        <input
          type="url"
          placeholder="https://your-server.example.com"
          autoComplete="off"
          spellCheck={false}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          style={{ minWidth: 320, flex: 1 }}
        />
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <input
          type={reveal ? 'text' : 'password'}
          placeholder="Access token (API_TOKEN), optional"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          style={{ minWidth: 320, flex: 1, fontFamily: 'var(--mono, monospace)' }}
        />
        <button className="btn ghost" type="button" onClick={() => setReveal(!reveal)}>
          {reveal ? 'Hide' : 'Show'}
        </button>
        <button className="btn primary" onClick={save}>Connect</button>
        <button className="btn ghost" onClick={reset}>Reset</button>
      </div>
    </Card>
    <div className="section" />
    {/* Remounted after a connection change so it reads the new server's keys. */}
    <KeysCard key={apiBase() + apiToken()} onSaved={onNotice} />
    </>
  );
}
