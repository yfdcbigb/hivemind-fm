import './index.css';

import { context, showLoginPrompt } from '@devvit/web/client';
import { type ReactNode, StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse, PlayResult } from '../shared/api';
import { CENTER, formatFm, leanText } from '../shared/scoring';
import { type ApiResult, apiGet, apiPost } from './api';
import { DebugPanel } from './game/DebugPanel';
import { Dial, type DialMode } from './game/Dial';
import { EndCard } from './game/EndCard';
import { useNow } from './game/hooks';
import { Logbook } from './game/Logbook';
import { Reveal } from './game/Reveal';
import { SignalChart } from './game/SignalChart';
import { chartHeader, firstListenerNote } from './lib/format';
import { HANDOFF_KEY, decodeHandoff } from './lib/handoff';
import { prefersReducedMotion, readSession } from './storage';
import { toast } from './toast';

type Phase = 'take' | 'call' | 'submitting' | 'reveal';

type Game = {
  phase: Phase;
  play: PlayResult | null;
  /** Opened on a post the player had already played (design §6.6). */
  alreadyPlayed: boolean;
  /** Fresh reveal right after submitting: animate the bars and the score. */
  fresh: boolean;
  /** Submitted as on-air but the day had rolled over → REPLAY (design §6.8). */
  rolledOver: boolean;
};

/** Minimum TUNING… time before the reveal (design §5.5). */
const TUNING_MS = 700;

const gameFrom = (init: InitResponse | null): Game => ({
  phase: init?.play ? 'reveal' : 'take',
  play: init?.play ?? null,
  alreadyPlayed: Boolean(init?.play),
  fresh: false,
  rolledOver: false,
});

const readBoot = (): InitResponse | null =>
  decodeHandoff(readSession(HANDOFF_KEY), context.postId, Date.now());

const debugFromUrl = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).has('debug');
  } catch {
    return false;
  }
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

// ---------- small presentational pieces ----------

type TopBarProps = {
  title: string;
  streak: number;
  lamp: 'on' | 'off' | 'blink';
  onLogoTap: () => void;
  onRules?: () => void;
};

const TopBar = ({ title, streak, lamp, onLogoTap, onRules }: TopBarProps) => (
  <header className="hfm-top">
    <span className="hfm-logo" onClick={onLogoTap}>
      HIVEMIND FM
    </span>
    <span className={`lamp${lamp === 'on' ? ' on' : ''}${lamp === 'blink' ? ' blink' : ''}`} />
    <span className="grow">{title}</span>
    {streak > 0 && <span className="chip num">STREAK {streak}</span>}
    {onRules && (
      <button type="button" className="icon-btn" aria-label="How to play" onClick={onRules}>
        ?
      </button>
    )}
  </header>
);

const RulesCard = ({ onClose }: { onClose: () => void }) => (
  <section className="card text-[15px]">
    <ol className="list-decimal pl-5 flex flex-col gap-1">
      <li>Tune to your honest take.</li>
      <li>Guess where the crowd's middle (median) lands.</li>
      <li>Score = 100 − 20 × MHz off.</li>
      <li>Live until 00:00 UTC, then it locks. One play a day.</li>
    </ol>
    <button type="button" className="link-btn" onClick={onClose}>
      got it
    </button>
  </section>
);

/** Loading / error frame: the faceplate skeleton with a status readout (§6.8). */
const Shell = ({ readout, children, onLogoTap }: { readout: string; children?: ReactNode; onLogoTap: () => void }) => (
  <div className="hfm-app">
    <TopBar title="" streak={0} lamp={readout === 'NO SIGNAL' ? 'off' : 'blink'} onLogoTap={onLogoTap} />
    <div className="radio">
      <div className="faceplate">
        <div className={`readout${readout === 'NO SIGNAL' ? '' : ' tuning'}`}>{readout}</div>
        <Dial mode="static" take={CENTER} call={CENTER} t={null} ariaLabel="FM band" valueText={readout} />
      </div>
    </div>
    {children}
  </div>
);

// ---------- app ----------

export const App = () => {
  const [boot] = useState(readBoot);
  const [init, setInit] = useState<InitResponse | null>(boot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [game, setGame] = useState<Game>(() => gameFrom(boot));
  const [swept, setSwept] = useState(Boolean(boot?.play));
  const [take, setTake] = useState(CENTER);
  const [takeMoved, setTakeMoved] = useState(false);
  const [call, setCall] = useState(CENTER);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [view, setView] = useState<'play' | 'logbook'>('play');
  const [debug, setDebug] = useState(debugFromUrl);
  const [rules, setRules] = useState(false);
  const [reduced] = useState(prefersReducedMotion);
  const now = useNow();
  const endRef = useRef<HTMLDivElement>(null);
  const taps = useRef<number[]>([]);

  const applyInit = useCallback((res: ApiResult<InitResponse>): void => {
    if (!res.ok) {
      setLoadError(res.message);
      return;
    }
    const data = res.data;
    setLoadError(null);
    setInit(data);
    const played = data.play;
    if (played) {
      // Already played (or played elsewhere meanwhile): go straight to the reveal.
      setGame((g) => {
        if (g.phase === 'submitting') return g;
        if (!g.play) {
          return { phase: 'reveal', play: played, alreadyPlayed: true, fresh: false, rolledOver: false };
        }
        // Revisit: replace the (possibly cached) result with the live one (§6.6).
        return g.alreadyPlayed ? { ...g, play: played } : g;
      });
      setSwept(true);
    }
  }, []);

  const loadInit = useCallback(
    (): Promise<void> => apiGet<InitResponse>('/api/init').then(applyInit),
    [applyInit]
  );

  // Always refresh on open, even when the splash handed over a cached init.
  useEffect(() => {
    let alive = true;
    void apiGet<InitResponse>('/api/init').then((res) => {
      if (alive) applyInit(res);
    });
    return () => {
      alive = false;
    };
  }, [applyInit]);

  const onLogoTap = () => {
    const t = Date.now();
    taps.current = [...taps.current.filter((x) => t - x < 700), t];
    if (taps.current.length >= 3) {
      taps.current = [];
      setDebug((d) => !d);
    }
  };

  const debugPanel = debug ? <DebugPanel onClose={() => setDebug(false)} /> : null;

  if (!init) {
    return loadError === null ? (
      <Shell readout="WARMING UP…" onLogoTap={onLogoTap}>
        {debugPanel}
      </Shell>
    ) : (
      <Shell readout="NO SIGNAL" onLogoTap={onLogoTap}>
        <p className="text-[var(--face)] font-bold text-center">Couldn't reach the station.</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setLoadError(null);
            void loadInit();
          }}
        >
          RETRY
        </button>
        {debugPanel}
      </Shell>
    );
  }

  const b = init.broadcast;
  if (init.mode === 'notBroadcast' || !b || init.day === null) {
    return (
      <div className="hfm-app">
        <TopBar title="" streak={0} lamp="off" onLogoTap={onLogoTap} />
        <section className="card">
          <p className="subject">Not a broadcast post</p>
          <p className="question">Open the newest HIVEMIND FM post to tune in.</p>
        </section>
        {debugPanel}
      </div>
    );
  }

  const { phase, play } = game;
  const loggedOut = init.mode === 'loggedOut';
  const closed = init.status === 'closed' || init.mode === 'replay';
  const revealed = phase === 'reveal' && play !== null;
  const streak = play?.streak ?? init.user?.streak ?? 0;
  const animate = game.fresh && !reduced;

  const lockTake = () => {
    setCall(take);
    setSubmitError(null);
    setGame((g) => ({ ...g, phase: 'call' }));
  };

  const submit = async () => {
    setSubmitError(null);
    setGame((g) => ({ ...g, phase: 'submitting' }));
    const wasOnAir = init.mode === 'onair';
    const started = Date.now();
    const res = await apiPost<PlayResult>('/api/submit', { take, call });
    const wait = (reduced ? 100 : TUNING_MS) - (Date.now() - started);
    if (wait > 0) await sleep(wait);
    if (res.ok) {
      const r = res.data;
      setSwept(r.alreadyPlayed || reduced);
      setGame({
        phase: 'reveal',
        play: r,
        alreadyPlayed: r.alreadyPlayed,
        fresh: !r.alreadyPlayed,
        rolledOver: wasOnAir && r.mode === 'replay',
      });
      if (!r.alreadyPlayed && !reduced) window.setTimeout(() => setSwept(true), 60);
      void loadInit(); // refresh streak / stats tiles
      return;
    }
    setGame((g) => ({ ...g, phase: 'call' }));
    if (res.loggedOut) {
      setInit({ ...init, mode: 'loggedOut' });
      toast('Log in to tune in');
      return;
    }
    setSubmitError(res.message);
    toast("Didn't go through — tap to retry");
  };

  // ----- dial -----
  const dialMode: DialMode = revealed ? 'reveal' : phase === 'take' ? 'take' : 'call';
  const dialTake = revealed ? play.take : take;
  const dialCall = revealed ? play.call : call;
  const editable = phase === 'take' || phase === 'call';
  const onDial = editable
    ? (p: number) => {
        if (phase === 'take') {
          setTake(p);
          setTakeMoved(true);
        } else setCall(p);
      }
    : undefined;
  const A = b.poleA.toUpperCase();
  const B = b.poleB.toUpperCase();
  const shownValue = phase === 'take' ? take : call;
  const readoutMain = revealed ? `CROWD ${formatFm(play.t)} FM` : `${formatFm(shownValue)} FM`;
  const readoutLean = leanText(revealed ? play.t : shownValue, A, B);
  const readoutText = `${readoutMain} · ${readoutLean}`;

  // ----- chips -----
  const chips: { key: string; text: string; cls: string }[] = [];
  if (phase === 'take') chips.push({ key: 's1', text: 'STEP 1 OF 2 · YOUR TAKE', cls: 'chip step' });
  if (phase === 'call' || phase === 'submitting')
    chips.push({ key: 's2', text: 'STEP 2 OF 2 · CROWD CALL', cls: 'chip step' });
  if (!revealed && closed && !loggedOut)
    chips.push({ key: 'rp', text: 'REPLAY — off air, not counted', cls: 'chip dark' });
  if (revealed && game.alreadyPlayed)
    chips.push({
      key: 'ap',
      text:
        play.mode === 'replay'
          ? "You already played this one — here's the signal."
          : play.status === 'final'
            ? "You tuned in — here's the final signal."
            : "You already tuned in today — here's the live signal.",
      cls: 'chip',
    });
  if (revealed && game.rolledOver)
    chips.push({
      key: 'ro',
      text: 'The broadcast closed while you were tuning — this play is a REPLAY (not counted).',
      cls: 'chip dark',
    });

  const prompt =
    phase === 'take'
      ? 'Where do YOU stand?'
      : phase === 'call' || phase === 'submitting'
        ? "Where will the CROWD's middle land?"
        : null;
  const firstNote = revealed ? firstListenerNote(play) : null;

  return (
    <div className="hfm-app">
      <TopBar
        title={`#${init.day} · ${b.subject}`}
        streak={streak}
        lamp={closed ? 'off' : 'on'}
        onLogoTap={onLogoTap}
        onRules={() => setRules((r) => !r)}
      />
      {rules && <RulesCard onClose={() => setRules(false)} />}
      {debugPanel}

      {view === 'logbook' ? (
        <Logbook onBack={() => setView('play')} />
      ) : (
        <>
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <span key={c.key} className={c.cls}>
                  {c.text}
                </span>
              ))}
            </div>
          )}

          <section className="card">
            {b.rerunOfDay !== null && <p className="muted">RERUN of broadcast #{b.rerunOfDay}</p>}
            <p className="subject">{b.subject}</p>
            <p className="question">{prompt ?? b.question}</p>
          </section>

          <div className="radio">
            <div className="faceplate">
              {revealed && (
                <>
                  <p className="font-extrabold text-[11px] num text-center">{chartHeader(play)}</p>
                  <SignalChart bins={play.hist} t={play.t} animate={animate} />
                </>
              )}
              <div
                className={`readout${phase === 'submitting' ? ' tuning' : ''}${revealed ? ' compact' : ''}`}
                aria-live="polite"
              >
                {phase === 'submitting' ? (
                  'TUNING…'
                ) : (
                  <>
                    {readoutMain} <small>· {readoutLean}</small>
                  </>
                )}
              </div>
              <Dial
                mode={dialMode}
                take={dialTake}
                call={dialCall}
                t={revealed ? play.t : null}
                sweep={swept}
                pins={revealed ? play.pins : null}
                onChange={onDial}
                ariaLabel={phase === 'take' ? 'Your take on the FM band' : 'Your crowd call on the FM band'}
                valueText={readoutText}
              />
              <div className="poles">
                <span className="pole a">◄ {b.poleA}</span>
                <span className="pole b">{b.poleB} ►</span>
              </div>
              {revealed && (
                <p className="muted mt-1 text-center">
                  Solid bars = listeners · hatched = house estimate (fades as more listeners tune in)
                </p>
              )}
            </div>
          </div>

          {firstNote && <p className="chip">{firstNote}</p>}

          {phase === 'take' && !takeMoved && !loggedOut && (
            <p className="text-[var(--face)] text-sm font-bold text-center">
              Drag the needle along the band (or use the arrow keys)
            </p>
          )}

          {loggedOut && !revealed ? (
            <section className="flex flex-col gap-2">
              <p className="text-[var(--face)] text-sm text-center">Log in to tune in. One play per listener per day.</p>
              <button type="button" className="btn primary" onClick={() => showLoginPrompt()}>
                LOG IN TO TUNE IN
              </button>
            </section>
          ) : phase === 'take' ? (
            <button type="button" className="btn take" disabled={!takeMoved} onClick={lockTake}>
              LOCK MY TAKE
            </button>
          ) : phase === 'call' || phase === 'submitting' ? (
            <section className="flex flex-col gap-1">
              <button
                type="button"
                className="btn primary"
                disabled={phase === 'submitting'}
                onClick={() => void submit()}
              >
                {phase === 'submitting' ? 'BROADCASTING…' : submitError ? 'RETRY BROADCAST' : 'BROADCAST MY CALL'}
              </button>
              {submitError && <p className="err text-center">Didn't go through: {submitError}</p>}
              {phase === 'call' && (
                <button
                  type="button"
                  className="link-btn text-[var(--face)]"
                  onClick={() => setGame((g) => ({ ...g, phase: 'take' }))}
                >
                  ◄ change my take
                </button>
              )}
            </section>
          ) : null}

          {revealed && (
            <>
              <Reveal
                play={play}
                poleA={b.poleA}
                poleB={b.poleB}
                now={now}
                animate={animate}
                onNext={() => endRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })}
              />
              <div ref={endRef}>
                <EndCard init={init} play={play} now={now} onLogbook={() => setView('logbook')} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
