import { navigateTo } from '@devvit/web/client';
import { useCallback, useEffect, useState } from 'react';
import type { LogbookResponse } from '../../shared/api';
import { apiGet } from '../api';
import { DIAL_W, xOf } from '../lib/dial';
import { absoluteUrl, logbookRow } from '../lib/format';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: LogbookResponse };

/** Small static band with the final crowd needle (amber). */
const MiniBand = ({ t, big }: { t: number | null; big: boolean }) => {
  const h = big ? 34 : 22;
  const band = h - 7;
  return (
    <svg className="mini-band" viewBox={`0 0 ${DIAL_W} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1={xOf(0)} x2={xOf(30)} y1={band + 4} y2={band + 4} stroke="var(--poleA)" strokeWidth={4} />
      <line x1={xOf(170)} x2={xOf(200)} y1={band + 4} y2={band + 4} stroke="var(--poleB)" strokeWidth={4} />
      {[0, 50, 100, 150, 200].map((p) => (
        <line key={p} x1={xOf(p)} x2={xOf(p)} y1={band} y2={band - 6} stroke="var(--ink)" strokeWidth={2} />
      ))}
      <line x1={xOf(0)} x2={xOf(200)} y1={band} y2={band} stroke="var(--ink)" strokeWidth={3} />
      {t !== null && (
        <>
          <line x1={xOf(t)} x2={xOf(t)} y1={2} y2={band + 2} stroke="var(--ink)" strokeWidth={7} />
          <line x1={xOf(t)} x2={xOf(t)} y1={3} y2={band + 1} stroke="var(--signal)" strokeWidth={4} />
        </>
      )}
    </svg>
  );
};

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
    <section className="card flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="subject">LOGBOOK</h2>
        <button type="button" className="link-btn" onClick={onBack}>
          ◄ back
        </button>
      </div>
      {state.kind === 'loading' && <p className="kicker tuning">TUNING…</p>}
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
            const top = i === 0;
            const yesterday = e.day === state.data.currentDay - 1;
            return (
              <button
                key={e.day}
                type="button"
                className={`row-btn${top ? ' top' : ''}`}
                disabled={!permalink}
                onClick={() => {
                  if (permalink) navigateTo(absoluteUrl(permalink));
                }}
              >
                {yesterday && <div className="kicker">Yesterday</div>}
                <div className="font-extrabold text-[15px]">{row.title}</div>
                <MiniBand t={e.tFinal} big={top} />
                <div className="muted num">
                  {row.crowd} · {row.you} · {row.listeners}
                </div>
              </button>
            );
          })}
          {state.data.topTuners.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="kicker">TOP TUNERS YESTERDAY</h3>
              <ol className="tuners num">
                {state.data.topTuners.map((t) => (
                  <li key={t.rank} className="chip">
                    {t.rank} u/{t.name} {t.points}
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
