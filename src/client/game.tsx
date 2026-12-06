import './game.css';

import { context, showLoginPrompt } from '@devvit/web/client';
import { type ReactNode, StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse, PlayResult } from '../shared/api';
import { CENTER, formatFm, leanText } from '../shared/scoring';
import { type ApiResult, apiGet, apiPost } from './api';
import * as audio from './audio';
import { DebugPanel } from './game/DebugPanel';
import { Dial, type DialMode } from './game/Dial';
import { EndCard } from './game/EndCard';
import { Flame } from './game/Flame';
import { useNow } from './game/hooks';
import { Logbook } from './game/Logbook';
import { Reveal } from './game/Reveal';
import { SignalChart } from './game/SignalChart';
import {
  LAMP_FLIP_MS,
  SCORE_MS,
  SCORE_START_MS,
  SIGNAL_FILL_MS,
  SWEEP_START_MS,
  TUNING_MS,
} from './game/timing';
import { knobAngle } from './lib/dial';
import { chartHeader, firstListenerNote } from './lib/format';
import { HANDOFF_KEY, decodeHandoff } from './lib/handoff';
import { HINT_TEXT, type HintStep, ONBOARDED_KEY, isFirstPlay, showStepHint } from './lib/onboarding';
import { HAPTICS, HAPTIC_GAP_MS, TICK_GAP_MS, createThrottle, dragFeedback, revealCues } from './lib/sound';
import { prefersReducedMotion, readLocal, readSession, writeLocal } from './storage';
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

/** localStorage flag: the hatched-bars explainer chip was dismissed (§6.2). */
const HATCH_SEEN_KEY = 'hfm:hatchSeen';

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

/** Marks the first-play tutorial as done: localStorage now, user hash on the server. */
const markOnboarded = (): void => {
  writeLocal(ONBOARDED_KEY, '1');
  void apiPost('/api/onboarded');
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

// ---------- small presentational pieces ----------

type TopBarProps = {
  title: string;
  /** Subject after the title; hidden on narrow screens (it's in the station card). */
  subtitle?: string;
  streak: number;
  lamp: 'on' | 'off' | 'blink';
  onLogoTap: () => void;
  onRules?: () => void;
  muted?: boolean;
  onToggleMute?: () => void;
};

/** Speaker icon for the mute toggle (waves when on, red cross when muted). */
const Speaker = ({ muted }: { muted: boolean }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
    <path d="M2.5 7.5h3.2l4.3-3.6v12.2l-4.3-3.6H2.5z" fill="var(--ink)" stroke="var(--ink)" strokeWidth={1.4} strokeLinejoin="round" />
    {muted ? (
      <path d="M13 7.5l5 5M18 7.5l-5 5" stroke="var(--needle)" strokeWidth={2.4} strokeLinecap="round" />
    ) : (
      <path d="M12.8 7.2a3.8 3.8 0 0 1 0 5.6M15.2 4.8a7.2 7.2 0 0 1 0 10.4" fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinecap="round" />
    )}
  </svg>
);

/** 44 px top bar (§6.3): logo + lamp · `#3 · Pineapple on pizza` · streak flame · `?` · mute. */
const TopBar = ({ title, subtitle, streak, lamp, onLogoTap, onRules, muted, onToggleMute }: TopBarProps) => (
  <header className="hfm-top">
    <span className="hfm-logo" onClick={onLogoTap}>
      HIVEMIND FM
    </span>
    <span className={`lamp${lamp === 'on' ? ' on warm' : ''}${lamp === 'blink' ? ' blink' : ''}`} />
    <span className="title">
      {title}
      {subtitle && <span className="title-sub"> · {subtitle}</span>}
    </span>
    {streak > 0 && (
      <span className="streak-badge num" aria-label={`Streak ${streak}`}>
        <Flame />
        {streak}
      </span>
    )}
    {onRules && (
      <button type="button" className="icon-btn" aria-label="How to play" onClick={onRules}>
        ?
      </button>
    )}
    {onToggleMute && (
      <button
        type="button"
        className="icon-btn"
        aria-label={muted ? 'Unmute sound' : 'Mute sound'}
        aria-pressed={muted}
        onClick={onToggleMute}
      >
        <Speaker muted={muted === true} />
      </button>
    )}
  </header>
);

/** 4-line rules card as a sheet from the bottom (§6.2); never covers the dial when closed. */
const RulesSheet = ({ onClose }: { onClose: () => void }) => (
  <section className="sheet" role="dialog" aria-label="How to play">
    <p className="kicker mb-2">HOW TO PLAY</p>
    <ol>
      <li>Tune to your honest take.</li>
      <li>Guess where the crowd's middle (median) lands.</li>
      <li>Score = 100 − 20 × MHz off.</li>
      <li>Live until 00:00 UTC, then it locks. One play a day.</li>
    </ol>
    <button type="button" className="btn small mt-3" onClick={onClose}>
      GOT IT
    </button>
  </section>
);

type RadioProps = {
  /** Grid value the tuning knob points at. */
  knob: number;
  /** LOCKED ON shake after the signal bars fill. */
  shake?: boolean;
  children: ReactNode;
};

/** The walnut cabinet: cream faceplate, then tuning knob · speaker grille · volume knob. */
const Radio = ({ knob, shake = false, children }: RadioProps) => (
  <div className={`cabinet${shake ? ' shake' : ''}`} style={shake ? { animationDelay: `${SIGNAL_FILL_MS}ms` } : undefined}>
    <div className="faceplate faceplate-stack">{children}</div>
    <div className="cabinet-foot" aria-hidden="true">
      <span className="knob">
        <i style={{ transform: `rotate(${knobAngle(knob)}deg)` }} />
      </span>
      <span className="grille">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="knob">
        <i style={{ transform: 'rotate(40deg)' }} />
      </span>
    </div>
  </div>
);

type ReadoutProps = { main: string; sub: string; tuning?: boolean; compact?: boolean };

/** Ink readout window with amber digits (§6.3): `101.4 FM` / `leans DELICACY`. */
const Readout = ({ main, sub, tuning = false, compact = false }: ReadoutProps) => (
  <div className={`readout${compact ? ' compact' : ''}`} aria-live="polite">
    <div className={`readout-main${tuning ? ' tuning' : ''}`}>{main}</div>
    <div className="readout-sub">{sub || ' '}</div>
  </div>
);

/** Loading / error frame: the radio skeleton with a status readout (§6.8). */
const Shell = ({ readout, children, onLogoTap }: { readout: string; children?: ReactNode; onLogoTap: () => void }) => {
  const off = readout === 'NO SIGNAL';
  return (
    <div className="hfm-app">
      <TopBar title="" streak={0} lamp={off ? 'off' : 'blink'} onLogoTap={onLogoTap} />
      <Radio knob={CENTER}>
        <Readout main={readout} sub="" tuning={!off} />
        <div className="dial-window">
          <Dial mode="static" take={CENTER} call={CENTER} t={null} ariaLabel="FM band" valueText={readout} />
        </div>
      </Radio>
      {children}
    </div>
  );
};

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
  const [callMoved, setCallMoved] = useState(false);
  /** First-play tutorial (§6.2); decided once, when the first init arrives. */
  const [tutorial, setTutorial] = useState<boolean | null>(() =>
    boot ? isFirstPlay(boot, readLocal(ONBOARDED_KEY)) : null
  );
  const [hintDismissed, setHintDismissed] = useState({ take: false, call: false });
  const [muted, setMutedState] = useState(audio.isMuted);
  const tickOk = useRef(createThrottle(TICK_GAP_MS));
  const buzzOk = useRef(createThrottle(HAPTIC_GAP_MS));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [view, setView] = useState<'play' | 'logbook'>('play');
  const [debug, setDebug] = useState(debugFromUrl);
  const [rules, setRules] = useState(false);
  const [hatchSeen, setHatchSeen] = useState(() => readLocal(HATCH_SEEN_KEY) === '1');
  const [reduced] = useState(prefersReducedMotion);
  const now = useNow();
  const endRef = useRef<HTMLDivElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const taps = useRef<number[]>([]);

  const applyInit = useCallback((res: ApiResult<InitResponse>): void => {
    if (!res.ok) {
      setLoadError(res.message);
      return;
    }
    const data = res.data;
    setLoadError(null);
    setInit(data);
    setTutorial((t) => t ?? isFirstPlay(data, readLocal(ONBOARDED_KEY)));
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

  // Fresh reveal: bring the score meter into view just before it counts up,
  // scrolling as little as possible so the dial stays on screen.
  const freshReveal = game.phase === 'reveal' && game.fresh;
  useEffect(() => {
    if (!freshReveal) return;
    const id = window.setTimeout(
      () => meterRef.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' }),
      reduced ? 0 : SCORE_START_MS - 250
    );
    return () => window.clearTimeout(id);
  }, [freshReveal, reduced]);

  // Sound + haptics for a fresh reveal (§5.4), timed to the §5.5 choreography.
  const revealPlay = freshReveal ? game.play : null;
  useEffect(() => {
    if (!revealPlay) return;
    const cues = revealCues({
      points: revealPlay.points,
      band: revealPlay.band,
      counted: revealPlay.counted,
      animate: !reduced,
      timing: {
        sweepStart: SWEEP_START_MS,
        scoreStart: SCORE_START_MS,
        scoreMs: SCORE_MS,
        signalFill: SIGNAL_FILL_MS,
        lampFlip: LAMP_FLIP_MS,
      },
    });
    const ids = cues.map((c) =>
      window.setTimeout(() => {
        audio.play(c.kind);
        if (c.haptic !== undefined) audio.buzz(c.haptic);
      }, c.at)
    );
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [revealPlay, reduced]);

  // The first reveal completes the tutorial (the server set `onboarded` on submit).
  useEffect(() => {
    if (freshReveal && tutorial) writeLocal(ONBOARDED_KEY, '1');
  }, [freshReveal, tutorial]);

  // The static bed only plays while dragging in phase 2.
  const phaseNow = game.phase;
  useEffect(() => {
    if (phaseNow !== 'call') audio.stopStatic();
    return () => audio.stopStatic();
  }, [phaseNow]);

  const toggleMute = () => {
    const next = !muted;
    audio.setMuted(next);
    setMutedState(next);
  };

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
        <p className="on-wall">Couldn't reach the station.</p>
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
        <section className="card station">
          <h1 className="subject">Not a broadcast post</h1>
          <p className="prompt">Open the newest HIVEMIND FM post to tune in.</p>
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
    audio.play('lockTake');
    audio.buzz(HAPTICS.lockTake);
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
      if (!r.alreadyPlayed && !reduced) window.setTimeout(() => setSwept(true), SWEEP_START_MS);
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
        const prev = phase === 'take' ? take : call;
        const fb = dragFeedback(prev, p);
        const t = performance.now();
        if (fb.tick && tickOk.current(t)) audio.play('detent');
        if (fb.haptic && buzzOk.current(t)) audio.buzz(HAPTICS.detent);
        if (phase === 'take') {
          setTake(p);
          setTakeMoved(true);
        } else {
          setCall(p);
          setCallMoved(true);
        }
      }
    : undefined;
  const A = b.poleA.toUpperCase();
  const B = b.poleB.toUpperCase();
  const shownValue = phase === 'take' ? take : call;
  const readoutMain = revealed ? `CROWD ${formatFm(play.t)} FM` : `${formatFm(shownValue)} FM`;
  const readoutLean = leanText(revealed ? play.t : shownValue, A, B);
  const readoutText = `${readoutMain} · ${readoutLean}`;
  // ----- first-play hints (§6.2): hand + dismissible chip until the first drag -----
  const hintStep: HintStep = phase === 'take' ? 'take' : phase === 'call' ? 'call' : 'other';
  const showHint =
    !loggedOut &&
    hintStep !== 'other' &&
    showStepHint({
      tutorial: tutorial === true,
      step: hintStep,
      moved: hintStep === 'take' ? takeMoved : callMoved,
      dismissed: hintDismissed[hintStep],
    });
  const dismissHint = (s: 'take' | 'call') => {
    setHintDismissed((d) => ({ ...d, [s]: true }));
    markOnboarded();
  };

  // ----- step chip + prompt (§6.2, §6.3) -----
  const step =
    phase === 'take'
      ? { key: 'take', text: 'STEP 1 OF 2 · YOUR TAKE', prompt: 'Where do YOU stand?' }
      : phase === 'call' || phase === 'submitting'
        ? { key: 'call', text: 'STEP 2 OF 2 · CROWD CALL', prompt: "Where will the CROWD's middle land?" }
        : null;

  // §6.6: on a revisit the station card says so (instead of the step prompt).
  const revisitLine =
    revealed && game.alreadyPlayed
      ? play.mode === 'replay'
        ? "You already played this one — here's the signal."
        : play.status === 'final'
          ? "You tuned in — here's the final signal."
          : "You already tuned in today — here's the live signal."
      : null;

  // ----- chips above the radio (hints never cover the dial) -----
  const chips: { key: string; text: string; cls: string; onTap?: () => void }[] = [];
  if (!revealed && closed && !loggedOut)
    chips.push({ key: 'rp', text: 'REPLAY — off air, not counted', cls: 'chip dark' });
  if (showHint) {
    const s = hintStep;
    chips.push({ key: `hint-${s}`, text: HINT_TEXT[s], cls: 'chip amber note', onTap: () => dismissHint(s) });
  }
  if (revealed && game.rolledOver)
    chips.push({
      key: 'ro',
      text: 'The broadcast closed while you were tuning — this play is a REPLAY (not counted).',
      cls: 'chip dark note',
    });
  const firstNote = revealed ? firstListenerNote(play) : null;
  if (firstNote) chips.push({ key: 'first', text: firstNote, cls: 'chip amber note' });
  if (revealed && !hatchSeen && play.houseWeight > 0)
    chips.push({
      key: 'hatch',
      text: 'Hatched bars = house estimate. They fade as more listeners tune in.',
      cls: 'chip note',
      onTap: () => {
        writeLocal(HATCH_SEEN_KEY, '1');
        setHatchSeen(true);
      },
    });

  const lockedOn = revealed && animate && play.band === 'LOCKED ON';

  return (
    <div className="hfm-app">
      <TopBar
        title={`#${init.day}`}
        subtitle={b.subject}
        streak={streak}
        lamp={closed ? 'off' : 'on'}
        onLogoTap={onLogoTap}
        onRules={() => setRules((r) => !r)}
        muted={muted}
        onToggleMute={toggleMute}
      />
      {rules && <RulesSheet onClose={() => setRules(false)} />}
      {debugPanel}

      {view === 'logbook' ? (
        <Logbook onBack={() => setView('play')} />
      ) : (
        <>
          <section className="card station">
            {step && (
              <span key={step.key} className={`chip step ${step.key}`}>
                {step.text}
              </span>
            )}
            {b.rerunOfDay !== null && <p className="kicker">RERUN of broadcast #{b.rerunOfDay}</p>}
            <h1 className="subject">{b.subject}</h1>
            {revealed ? (
              revisitLine && <p className="prompt">{revisitLine}</p>
            ) : (
              <p className="prompt">{step ? step.prompt : b.question}</p>
            )}
          </section>

          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chips.map((c) =>
                c.onTap ? (
                  <button key={c.key} type="button" className={c.cls} onClick={c.onTap} aria-label={`${c.text} (tap to dismiss)`}>
                    <span>{c.text}</span>
                    <span className="chip-x" aria-hidden="true">
                      ✕
                    </span>
                  </button>
                ) : (
                  <span key={c.key} className={c.cls}>
                    {c.text}
                  </span>
                )
              )}
            </div>
          )}

          <Radio knob={revealed ? play.call : shownValue} shake={lockedOn}>
            {phase === 'submitting' ? (
              <Readout main="TUNING…" sub="" tuning />
            ) : (
              <Readout main={readoutMain} sub={readoutLean} compact={revealed} />
            )}
            <div className="dial-window">
              {revealed && (
                <>
                  <p className="chart-head num">{chartHeader(play)}</p>
                  <SignalChart bins={play.hist} t={play.t} animate={animate} />
                </>
              )}
              <Dial
                mode={dialMode}
                take={dialTake}
                call={dialCall}
                t={revealed ? play.t : null}
                sweep={swept}
                pins={revealed ? play.pins : null}
                hint={showHint}
                onChange={onDial}
                onDragStart={phase === 'call' ? audio.startStatic : undefined}
                onDragEnd={audio.stopStatic}
                ariaLabel={phase === 'take' ? 'Your take on the FM band' : 'Your crowd call on the FM band'}
                valueText={readoutText}
              />
            </div>
            <div className="poles">
              <span className="pole a">◄ {b.poleA}</span>
              <span className="pole b">{b.poleB} ►</span>
            </div>
          </Radio>

          {loggedOut && !revealed ? (
            <section className="flex flex-col gap-3">
              <p className="on-wall">Log in to tune in. One play per listener per day.</p>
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
              {submitError && <p className="err on-wall">Didn't go through: {submitError}</p>}
              {phase === 'call' && (
                <button
                  type="button"
                  className="link-btn self-center text-[var(--face)]"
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
                meterRef={meterRef}
                onNext={() => endRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })}
              />
              <div ref={endRef}>
                <EndCard
                  init={init}
                  play={play}
                  now={now}
                  animate={animate}
                  onLogbook={() => setView('logbook')}
                />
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
  audio.initAudio();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
