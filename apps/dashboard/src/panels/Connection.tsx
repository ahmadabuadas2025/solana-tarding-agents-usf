import { KeysCard } from './Keys';
import { runsInBrowser } from '../connection';

/**
 * Setup. On the hosted site the engine runs in this tab, so all that is
 * needed is the keys: typed in, or loaded from a .env file.
 */
export function Connection({ onNotice }: { onSaved?: () => void; onNotice: (m: string) => void }) {
  const inBrowser = runsInBrowser();
  return (
    <>
      {inBrowser && (
        <div className="banner warn" style={{ marginBottom: 16 }}>
          The trading engine runs inside this browser tab. Keep the tab open for the agents to keep
          trading; close it and they pause, then pick up from the saved state when you come back.
          Everything (keys, trades, settings) is stored in this browser only.
        </div>
      )}
      <KeysCard onSaved={onNotice} />
    </>
  );
}
