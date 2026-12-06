import { useState } from 'react';
import { apiRaw } from '../api';

const CALLS: { label: string; path: string; method: 'GET' | 'POST' }[] = [
  { label: 'spike status', path: '/api/spike/status', method: 'GET' },
  { label: 'spike reply', path: '/api/spike/reply', method: 'POST' },
  { label: 'spike subscribe', path: '/api/spike/subscribe', method: 'POST' },
  { label: 'init', path: '/api/init', method: 'GET' },
  { label: 'signal', path: '/api/signal', method: 'GET' },
  { label: 'logbook', path: '/api/logbook', method: 'GET' },
];

/**
 * Hidden playtest panel (open with `?debug=1` or a triple tap on the logo).
 * Calls the platform-spike endpoints and shows the raw JSON.
 */
export const DebugPanel = ({ onClose }: { onClose: () => void }) => {
  const [out, setOut] = useState('Results appear here.');
  const [busy, setBusy] = useState(false);
  const run = async (path: string, method: 'GET' | 'POST') => {
    setBusy(true);
    setOut(`${method} ${path} …`);
    setOut(await apiRaw(path, method));
    setBusy(false);
  };
  return (
    <section className="card debug flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="font-black">DEBUG</h2>
        <button type="button" className="link-btn" onClick={onClose}>
          close
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {CALLS.map((c) => (
          <button
            key={c.path}
            type="button"
            className="btn small"
            style={{ fontSize: 12, minHeight: 36, boxShadow: 'none' }}
            disabled={busy}
            onClick={() => void run(c.path, c.method)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <pre>{out}</pre>
    </section>
  );
};
