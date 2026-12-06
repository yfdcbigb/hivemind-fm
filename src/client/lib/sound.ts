/**
 * Pure sound/haptics rules (design §5.4). No Web Audio here: the engine lives
 * in `../audio.ts` and is imported only by game.html, never by the splash.
 */
import type { Band } from '../../shared/scoring';

// ---------- settings ----------

/** localStorage key for the top-bar mute toggle (§5.4, §6.3). */
export const MUTE_KEY = 'hfm:mute';
/** Sound is on by default; it can only start after a user gesture anyway. */
export const DEFAULT_MUTED = false;

export const parseMuted = (raw: string | null): boolean => {
  if (raw === null) return DEFAULT_MUTED;
  return raw === '1' || raw === 'true';
};

export const serializeMuted = (muted: boolean): string => (muted ? '1' : '0');

// ---------- dragging ----------

/** Detent tick every 0.5 MHz (5 grid steps), haptic pulse every whole MHz. */
export const TICK_STEP = 5;
export const HAPTIC_STEP = 10;
/** Minimum gap between two drag ticks / two drag pulses (fast flicks stay pleasant). */
export const TICK_GAP_MS = 35;
export const HAPTIC_GAP_MS = 70;

/** Number of `step` boundaries crossed moving prev → next (either direction). */
export const detentsCrossed = (prev: number, next: number, step: number): number =>
  Math.abs(Math.floor(next / step) - Math.floor(prev / step));

/**
 * Leading-edge throttle on an injected clock: returns true when the event may
 * fire (at most once per `gapMs`).
 */
export const createThrottle = (gapMs: number): ((now: number) => boolean) => {
  let last = Number.NEGATIVE_INFINITY;
  return (now: number): boolean => {
    if (now - last < gapMs) return false;
    last = now;
    return true;
  };
};

export type DragFeedback = { tick: boolean; haptic: boolean };

/** What one needle move should trigger, before throttling. */
export const dragFeedback = (prev: number, next: number): DragFeedback => ({
  tick: detentsCrossed(prev, next, TICK_STEP) > 0,
  haptic: detentsCrossed(prev, next, HAPTIC_STEP) > 0,
});

// ---------- reveal ----------

export type Sting = 'chime' | 'ding' | 'fizz' | null;

/**
 * Sound after the signal bars fill, per score band: LOCKED ON gets the 3-note
 * arpeggio (§5.4), CLEAR SIGNAL a single bell, SOME STATIC nothing extra,
 * HEAVY STATIC / DEAD AIR a burst of static.
 */
export const bandSting = (band: Band): Sting => {
  switch (band) {
    case 'LOCKED ON':
      return 'chime';
    case 'CLEAR SIGNAL':
      return 'ding';
    case 'SOME STATIC':
      return null;
    case 'HEAVY STATIC':
    case 'DEAD AIR':
      return 'fizz';
  }
};

/**
 * C1: haptics are separate from the sound mute. They follow the device: on
 * only where `navigator.vibrate` exists (Android browsers; iOS has none),
 * where the OS / browser may still ignore them, and off under
 * `prefers-reduced-motion`. No in-game toggle.
 */
export const hapticsEnabled = (o: { canVibrate: boolean; reducedMotion: boolean }): boolean =>
  o.canVibrate && !o.reducedMotion;

/** Vibration patterns (ms). Only LOCKED ON buzzes on the reveal besides lock-in. */
export const HAPTICS = {
  detent: 6,
  lockTake: 12,
  lockIn: 30,
  lockedOn: [20, 40, 20],
} as const;

export type CueKind = 'lockIn' | 'sweep' | 'tick' | 'chime' | 'ding' | 'fizz' | 'clunk';
/** Every synthesized sound: reveal cues plus the drag detent and the take thunk. */
export type SoundKind = CueKind | 'detent' | 'lockTake';

export type Cue = {
  /** ms after the reveal mounts */
  at: number;
  kind: CueKind;
  haptic?: number | readonly number[];
};

export type RevealTiming = {
  sweepStart: number;
  scoreStart: number;
  scoreMs: number;
  signalFill: number;
  lampFlip: number;
};

/**
 * When the score count-up (ease-out cubic, see useCountUp) passes each
 * multiple of 10: value(k) = P·(1 − (1 − k)³) ⇒ k = 1 − ∛(1 − m/P).
 */
export const scoreTickTimes = (points: number, startMs: number, durationMs: number): number[] => {
  const out: number[] = [];
  if (points <= 0) return out;
  for (let m = 10; m <= points; m += 10) {
    const k = 1 - Math.cbrt(1 - m / points);
    out.push(Math.round(startMs + durationMs * k));
  }
  return out;
};

export type RevealCueInput = {
  points: number;
  band: Band;
  /** On-air play: the newest streak lamp flips on, with a clunk. */
  counted: boolean;
  /** False for reduced motion: no sweep, no count-up ticks, just the result. */
  animate: boolean;
  timing: RevealTiming;
};

/** Sound + haptic schedule for a fresh reveal (§5.4 × §5.5 choreography). */
export const revealCues = ({ points, band, counted, animate, timing }: RevealCueInput): Cue[] => {
  const cues: Cue[] = [{ at: 0, kind: 'lockIn', haptic: HAPTICS.lockIn }];
  const sting = bandSting(band);
  if (!animate) {
    if (sting) cues.push({ at: 150, kind: sting, ...(sting === 'chime' ? { haptic: HAPTICS.lockedOn } : {}) });
    return cues;
  }
  cues.push({ at: timing.sweepStart, kind: 'sweep' });
  for (const at of scoreTickTimes(points, timing.scoreStart, timing.scoreMs)) cues.push({ at, kind: 'tick' });
  if (sting) cues.push({ at: timing.signalFill, kind: sting, ...(sting === 'chime' ? { haptic: HAPTICS.lockedOn } : {}) });
  if (counted) cues.push({ at: timing.lampFlip, kind: 'clunk' });
  return cues;
};
