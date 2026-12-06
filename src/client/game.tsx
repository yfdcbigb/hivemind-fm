import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse } from '../shared/api';

// Temporary platform-spike screen (see ../docs/platform-spike.md).
// Replaced by the real game UI in the next milestone.

const callApi = async (path: string, method: 'GET' | 'POST') => {
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    const text = await res.text();
    return `HTTP ${res.status}\n${text}`;
  } catch (err) {
    return `Request failed: ${String(err)}`;
  }
};

export const App = () => {
  const [username, setUsername] = useState<string | null>(null);
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const init = async () => {
      try {
        const res = await fetch('/api/init');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: InitResponse = await res.json();
        setUsername(data.username);
      } catch (err) {
        console.error('Failed to init', err);
      }
    };
    void init();
  }, []);

  const run = async (path: string, method: 'GET' | 'POST') => {
    setBusy(true);
    setOutput(`${method} ${path} …`);
    setOutput(`${method} ${path}\n${await callApi(path, method)}`);
    setBusy(false);
  };

  const buttonClass =
    'h-11 px-4 rounded-full bg-[#d93900] text-white font-medium cursor-pointer disabled:opacity-50';

  return (
    <div className="flex flex-col items-center min-h-screen gap-4 p-4 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100">
      <h1 className="text-2xl font-bold">📻 HIVEMIND FM — spike</h1>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {username ? `Signed in as u/${username}` : 'Loading…'}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          className={buttonClass}
          disabled={busy}
          onClick={() => void run('/api/spike/reply', 'POST')}
        >
          Reply under pinned comment
        </button>
        <button
          className={buttonClass}
          disabled={busy}
          onClick={() => void run('/api/spike/subscribe', 'POST')}
        >
          Subscribe
        </button>
        <button
          className={buttonClass}
          disabled={busy}
          onClick={() => void run('/api/spike/status', 'GET')}
        >
          Status
        </button>
      </div>
      <pre className="w-full max-w-xl whitespace-pre-wrap break-all text-xs bg-gray-100 dark:bg-gray-800 p-3 rounded">
        {output || 'Results appear here.'}
      </pre>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
