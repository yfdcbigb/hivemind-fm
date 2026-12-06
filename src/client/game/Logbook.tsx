import { navigateTo } from '@devvit/web/client';
import { useCallback, useEffect, useState } from 'react';
import type { LogbookResponse } from '../../shared/api';
import { apiGet } from '../api';
import { pctOf } from '../lib/dial';
import { absoluteUrl, logbookRow } from '../lib/format';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: LogbookResponse };

/** Logbook (design §6.7): the last 7 broadcasts + yesterday's top tuners. */
export const Logbook = ({ onBack }: { onBack: () => void }) => {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(
    (): Promise<void> =>
      apiGet<LogbookResponse>('/api/logbook').then((res) =>
        setState(res.ok ? { kind: 'ready', data: res.data } : { kind: 'error', message: res.message })
      ),
    []
  );

  useEffect(() => {
    let alive = true;
    void apiGet<LogbookResponse>('/api/logbook').then((res) => {
      if (alive) setState(res.ok ? { kind: 'ready', data: res.data } : { kind: 'error', message: res.message });
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className="card flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="font-black text-lg">LOGBOOK</h2>
        <button type="button" className="link-btn" onClick={onBack}>
          ◄ back
        </button>
      </div>
      {state.kind === 'loading' && <p className="muted tuning">TUNING…</p>}
      {state.kind === 'error' && (
        <>
          <p className="err">NO SIGNAL · {state.message}</p>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setState({ kind: 'loading' });
              void load();
            }}
          >
            RETRY
          </button>
        </>
      )}
      {state.kind === 'ready' && (
        <>
          {state.data.entries.length === 0 && <p className="muted">No past broadcasts yet. Check back tomorrow.</p>}
          {state.data.entries.map((e, i) => {
            const row = logbookRow(e);
            const permalink = e.permalink;
            return (
              <button
                key={e.day}
                type="button"
                className="row-btn"
                disabled={!permalink}
                onClick={() => {
                  if (permalink) navigateTo(absoluteUrl(permalink));
                }}
              >
                <div className="font-extrabold text-sm">
                  {i === 0 ? 'YESTERDAY · ' : ''}
                  {row.title}
                </div>
                <div className="relative h-3 my-1 border-b-2 border-[var(--ink)]">
                  {e.tFinal !== null && (
                    <span
                      className="absolute bottom-0 w-[4px] h-3 -ml-[2px] bg-[var(--signal)] border border-[var(--ink)]"
                      style={{ left: `${pctOf(e.tFinal)}%` }}
                    />
                  )}
                </div>
                <div className="muted num">
                  {row.crowd} · {row.you} · {row.listeners}
                </div>
              </button>
            );
          })}
          {state.data.topTuners.length > 0 && (
            <div className="mt-2">
              <h3 className="font-black text-sm">TOP TUNERS YESTERDAY</h3>
              <ol className="text-sm num">
                {state.data.topTuners.map((t) => (
                  <li key={t.rank}>
                    {t.rank}. u/{t.name} · {t.points}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}
    </section>
  );
};
