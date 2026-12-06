import './game.css';

import { context, showLoginPrompt } from '@devvit/web/client';
import { type ReactNode, StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse, PlayResult } from '../shared/api';
import { crowdTag, estimateLine, revealHint } from '../shared/copy';
import { CENTER, CURVE_DIV, MISS_CUTOFF_MHZ, MISS_FLOOR, formatFm, leanText } from '../shared/scoring';
import { type ApiResult, apiGet, apiPost } from './api';
import * as audio from './audio';
import { DebugPanel } from './game/DebugPanel';
import { Dial, type DialMode } from './game/Dial';
import { EndCard } from './game/EndCard';
import { Flame } from './game/Flame';
import { useNow } from './game/hooks';
import { Logbook } from './game/Logbook';
import { Reveal, RevealTopLine } from './game/Reveal';
import { SignalChart } from './game/SignalChart';
import {
  LAMP_FLIP_MS,
  SCORE_MS,
  SCORE_START_MS,
  SIGNAL_FILL_MS,
  SWEEP_START_MS,
  TUNING_MS,
} from './game/timing';
import { guessStart, knobAngle } from './lib/dial';
import { GUESS_LEGEND, chartHeader, recapLine } from './lib/format';
import { HANDOFF_KEY, decodeHandoff } from './lib/handoff';
import { type HintStep, isFirstPlay, showHand } from './lib/onboarding';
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

/** localStorage flag: the reveal hint line (striped bars) was dismissed (§6.2, V3-B #7). */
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

/** 3-line rules card as a sheet from the bottom (§6.2, M2-C); never covers the dial when closed. */
const RulesSheet = ({ onClose }: { onClose: () => void }) => (
  <section className="sheet" role="dialog" aria-label="How to play">
    <p className="kicker mb-2">HOW TO PLAY</p>
    <ol>
      <li>Say what YOU think. Your opinion doesn't score.</li>
      <li>Guess where EVERYONE ELSE lands: the middle of all opinions.</li>
      <li>
        The closer your guess, the more points: Score = 100 × e^(−d²/{CURVE_DIV}), d = MHz off (1 off ≈ 88, 2 off ≈ 61).
        Within {MISS_CUTOFF_MHZ} MHz you always get at least {MISS_FLOOR}. One play a day.
      </li>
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
  const [tutorial, setTutorial] = useState<boolean | null>(() => (boot ? isFirstPlay(boot) : null));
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
  const taps = useRef<number[]>([]);

  const applyInit = useCallback((res: ApiResult<InitResponse>): void => {
    if (!res.ok) {
      setLoadError(res.message);
      return;
    }
    const data = res.data;
    setLoadError(null);
    setInit(data);
    setTutorial((t) => t ?? isFirstPlay(data));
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

  // Fresh reveal (V3-B #7): back to the top, where the result line, the chart
  // and the whole dial fit on one 360×640 screen.
  const freshReveal = game.phase === 'reveal' && game.fresh;
  useEffect(() => {
    if (!freshReveal) return;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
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
  if (init.mode === 'notBroadcast' || !b || init.day === null || init.no === null) {
    return (
      <div className="hfm-app">
        <TopBar title="" streak={0} lamp="off" onLogoTap={onLogoTap} />
        <section className="card station">
          <h1 className="subject">Not a broadcast post</h1>
          <p className="prompt">Open the newest HIVEMIND FM post to play.</p>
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
    // M2-C: the red needle never starts on the blue YOU pin (unless already placed).
    if (!callMoved) setCall(guessStart(take));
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
      toast('Log in to play');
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
  // V3-A: "EST." while the crowd value is mostly the house estimate (n < 20 real players).
  const readoutMain = revealed ? `${crowdTag(play.n)} ${formatFm(play.t)} FM` : `${formatFm(shownValue)} FM`;
  const readoutLean = leanText(revealed ? play.t : shownValue, A, B);
  const readoutText = `${readoutMain} · ${readoutLean}`;
  // ----- first-play hints (§6.2, M2-C): hand on the needle + wiggle until the first drag.
  // The step subline carries the words (no extra chip, so the lock button stays above the fold).
  const hintStep: HintStep = phase === 'take' ? 'take' : phase === 'call' ? 'call' : 'other';
  const stepMoved = hintStep === 'take' ? takeMoved : callMoved;
  const hand = !loggedOut && showHand({ tutorial: tutorial === true, step: hintStep, moved: stepMoved });

  // ----- step chip + question (§6.2, §6.3, M2-C plain English) -----
  const step =
    phase === 'take'
      ? {
          key: 'take',
          text: 'STEP 1 OF 2',
          prompt: 'What do YOU think?',
          sub: "Drag the blue ● YOU needle to your honest opinion. This part doesn't score.",
        }
      : phase === 'call' || phase === 'submitting'
        ? {
            key: 'call',
            text: 'STEP 2 OF 2',
            prompt: 'Where will EVERYONE ELSE land?',
            sub: "Blue ● = your opinion. Drag the red ◆ GUESS needle to the middle of everyone's opinions. This is what scores.",
          }
        : null;

  // §6.6: on a revisit the station card says so (above the lead sentence).
  const revisitLine =
    revealed && game.alreadyPlayed
      ? play.mode === 'replay'
        ? 'You already played this one. Here are the results.'
        : play.status === 'final'
          ? 'You played this one. Here is the final result.'
          : 'You already played today. Here is the crowd right now.'
      : null;

  // ----- chips above the radio (hints never cover the dial) -----
  const chips: { key: string; text: string; cls: string; onTap?: () => void }[] = [];
  if (!revealed && closed && !loggedOut)
    chips.push({ key: 'rp', text: "PRACTICE: this day is over, so it won't score", cls: 'chip dark' });
  if (revealed && game.rolledOver)
    chips.push({
      key: 'ro',
      text: 'The day ended while you were playing, so this one is practice (not scored).',
      cls: 'chip dark note',
    });
  // V3-B #7: one merged, dismissible hint line (tiny crowd + striped bars).
  const hint = revealed ? revealHint(play.n, play.status === 'live' && play.mode === 'onair') : null;
  if (hint && !hatchSeen)
    chips.push({
      key: 'hatch',
      text: hint,
      cls: 'chip note',
      onTap: () => {
        writeLocal(HATCH_SEEN_KEY, '1');
        setHatchSeen(true);
      },
    });

  const lockedOn = revealed && animate && play.band === 'LOCKED ON';
  // V3-B #8: yesterday's final result, first thing on the opening screen (step 1 only,
  // so step 2's lock button stays above the fold at 360×640).
  const recap = phase === 'take' && !loggedOut ? recapLine(init.yesterday) : null;

  return (
    <div className="hfm-app">
      <TopBar
        title={`#${init.no}`}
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
          {recap && <p className="chip amber note recap num">{recap}</p>}
          <section className="card station">
            {step && (
              <span key={step.key} className={`chip step ${step.key}`}>
                {step.text}
              </span>
            )}
            {b.rerunOfDay !== null && <p className="kicker">RERUN of broadcast #{b.rerunOfDay}</p>}
            <h1 className="subject">{b.subject}</h1>
            {revealed ? (
              <>
                {revisitLine && <p className="kicker">{revisitLine}</p>}
                {/* V3-B #7: ONE result line; the dial pills carry the guess and crowd values */}
                <RevealTopLine play={play} animate={animate} />
              </>
            ) : step ? (
              <>
                <p className="step-q">{step.prompt}</p>
                <p className="step-sub">{step.sub}</p>
              </>
            ) : (
              <p className="prompt">{b.question}</p>
            )}
          </section>

          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chips.map((c) =>
                c.onTap ? (
                  <button key={c.key} type="button" className={c.cls} onClick={c.onTap} aria-label={`${c.text} (tap to dismiss)`}>
                    <span>{c.text}</span>
                    <span className="chip-x" aria-hidden="true">
                      ×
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
            {/* V3-B #7: no readout on the reveal (it repeated the crowd pill) */}
            {phase === 'submitting' ? (
              <Readout main="TUNING…" sub="" tuning />
            ) : revealed ? null : (
              <Readout main={readoutMain} sub={readoutLean} />
            )}
            <div className="dial-window">
              {revealed && (
                <>
                  <p className="chart-head num">
                    {chartHeader(play)}
                    {hint && hatchSeen && (
                      <button
                        type="button"
                        className="help-q"
                        aria-label="What are the striped bars?"
                        onClick={() => setHatchSeen(false)}
                      >
                        ?
                      </button>
                    )}
                  </p>
                  {estimateLine(play.n) && <p className="chart-head est num">{estimateLine(play.n)}</p>}
                  {play.guesses && (
                    <p className="chart-head legend">
                      <span className="lg-guess" aria-hidden="true" /> {GUESS_LEGEND}
                    </p>
                  )}
                  <SignalChart bins={play.hist} guesses={play.guesses} t={play.t} animate={animate} />
                </>
              )}
              <Dial
                mode={dialMode}
                take={dialTake}
                call={dialCall}
                t={revealed ? play.t : null}
                n={revealed ? play.n : null}
                sweep={swept}
                pins={revealed ? play.pins : null}
                hint={hand}
                wiggle={editable && !stepMoved}
                onChange={onDial}
                onDragStart={phase === 'call' ? audio.startStatic : undefined}
                onDragEnd={audio.stopStatic}
                ariaLabel={phase === 'take' ? 'Your opinion on the dial' : 'Your guess for the crowd on the dial'}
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
              <p className="on-wall">Log in to play. One play per person per day.</p>
              <button type="button" className="btn primary" onClick={() => showLoginPrompt()}>
                LOG IN TO PLAY
              </button>
            </section>
          ) : phase === 'take' ? (
            <button type="button" className="btn take" disabled={!takeMoved} onClick={lockTake}>
              LOCK MY OPINION
            </button>
          ) : phase === 'call' || phase === 'submitting' ? (
            <section className="flex flex-col gap-1">
              <button
                type="button"
                className="btn primary"
                disabled={phase === 'submitting' || !callMoved}
                onClick={() => void submit()}
              >
                {phase === 'submitting' ? 'LOCKING…' : submitError ? 'TRY AGAIN' : 'LOCK MY GUESS'}
              </button>
              {phase === 'call' && !callMoved && (
                <p className="on-wall">Move the red needle first (drag it or tap the dial).</p>
              )}
              {submitError && <p className="err on-wall">Didn't go through: {submitError}</p>}
              {phase === 'call' && (
                <button
                  type="button"
                  className="link-btn self-center text-[var(--face)]"
                  onClick={() => setGame((g) => ({ ...g, phase: 'take' }))}
                >
                  ◄ change my opinion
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
                <EndCard
                  init={init}
                  play={play}
                  now={now}
                  animate={animate}
                  onLogbook={() => {
                    // Leaving the reveal ends its one-time animations (no replay on the way back).
                    setGame((g) => ({ ...g, fresh: false }));
                    setView('logbook');
                  }}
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
