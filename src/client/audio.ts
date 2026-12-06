/**
 * Synthesized radio sounds (Web Audio, no files) and haptics (design §5.4).
 * game.html only: the splash bundle must never import this module.
 *
 * The AudioContext is created lazily inside the first user gesture (browsers
 * refuse to start audio before one). C1: the mute toggle is sound only;
 * haptics follow the device (see `hapticsEnabled`).
 */
import { MUTE_KEY, type SoundKind, hapticsEnabled, parseMuted, serializeMuted } from './lib/sound';
import { prefersReducedMotion, readLocal, writeLocal } from './storage';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let bed: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
let muted = parseMuted(readLocal(MUTE_KEY));

/** −30 dB static bed while dragging the crowd call (§5.4: constant volume). */
const BED_GAIN = 0.0316;

const makeContext = (): AudioContext | null => {
  if (typeof AudioContext === 'undefined') return null;
  try {
    const c = new AudioContext();
    const g = c.createGain();
    g.gain.value = 0.9;
    g.connect(c.destination);
    master = g;
    return c;
  } catch {
    return null;
  }
};

/** Create/resume the context. Call only from a user gesture handler. */
const unlock = (): void => {
  if (muted) return;
  if (!ctx) ctx = makeContext();
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
};

let listening = false;
/** Installs one-time-ish gesture listeners that unlock audio on the first tap/key. */
export const initAudio = (): void => {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) {
    window.addEventListener(type, unlock, opts);
  }
};

export const isMuted = (): boolean => muted;

export const setMuted = (next: boolean): void => {
  muted = next;
  writeLocal(MUTE_KEY, serializeMuted(next));
  if (next) {
    stopStatic();
    if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => undefined);
  } else {
    unlock(); // the toggle tap is itself a user gesture
  }
};

/** Running context + output, or null when muted / unavailable / not unlocked yet. */
const out = (): { c: AudioContext; dest: GainNode } | null => {
  if (muted || !ctx || !master || ctx.state !== 'running') return null;
  return { c: ctx, dest: master };
};

const noiseBuffer = (c: AudioContext): AudioBuffer => {
  if (noise && noise.sampleRate === c.sampleRate) return noise;
  const len = c.sampleRate;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noise = buf;
  return buf;
};

type ToneOpts = {
  freq: number;
  /** Glide target (Hz) over the tone's duration. */
  to?: number;
  type?: OscillatorType;
  gain: number;
  /** seconds */
  dur: number;
  /** seconds from now */
  delay?: number;
  attack?: number;
};

const tone = (o: ToneOpts): void => {
  const a = out();
  if (!a) return;
  const { c, dest } = a;
  const t0 = c.currentTime + (o.delay ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t0);
  if (o.to !== undefined) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
  const attack = o.attack ?? 0.004;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  osc.connect(g).connect(dest);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.02);
};

type NoiseOpts = {
  gain: number;
  dur: number;
  filter: BiquadFilterType;
  freq: number;
  /** Filter frequency path over the duration (Hz). */
  sweep?: readonly number[];
  q?: number;
};

const noiseBurst = (o: NoiseOpts): void => {
  const a = out();
  if (!a) return;
  const { c, dest } = a;
  const t0 = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = o.filter;
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.freq, t0);
  o.sweep?.forEach((hz, i, all) => {
    f.frequency.exponentialRampToValueAtTime(hz, t0 + (o.dur * (i + 1)) / all.length);
  });
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.gain, t0 + 0.02);
  g.gain.setValueAtTime(o.gain, t0 + o.dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
  src.connect(f).connect(g).connect(dest);
  src.start(t0);
  src.stop(t0 + o.dur + 0.02);
};

// ---------- the sounds ----------

/** Detent click: ~2 ms at 1.5 kHz (every 0.5 MHz while dragging). */
const detentTick = (): void => tone({ freq: 1500, type: 'square', gain: 0.07, dur: 0.012, attack: 0.001 });

/** LOCK MY TAKE: a low mechanical thunk. */
const thunk = (): void => {
  tone({ freq: 150, to: 55, gain: 0.5, dur: 0.11, attack: 0.002 });
  noiseBurst({ gain: 0.05, dur: 0.04, filter: 'lowpass', freq: 900 });
};

/** Static bed while dragging the crowd call (constant level, so it can't leak where the crowd is). */
export const startStatic = (): void => {
  if (bed) return;
  const a = out();
  if (!a) return;
  const { c, dest } = a;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 1800;
  f.Q.value = 0.6;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, c.currentTime);
  g.gain.exponentialRampToValueAtTime(BED_GAIN, c.currentTime + 0.05);
  src.connect(f).connect(g).connect(dest);
  src.start();
  bed = { src, gain: g };
};

export const stopStatic = (): void => {
  if (!bed) return;
  const { src, gain } = bed;
  bed = null;
  try {
    const t = gain.context.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    src.stop(t + 0.08);
  } catch {
    // already stopped
  }
};

const SOUNDS: Record<SoundKind, () => void> = {
  detent: () => detentTick(),
  lockTake: () => thunk(),
  // Lock-in: 660 + 990 Hz, 180 ms (§5.4).
  lockIn: () => {
    tone({ freq: 660, gain: 0.16, dur: 0.18 });
    tone({ freq: 990, gain: 0.12, dur: 0.18 });
  },
  // Reveal sweep: band-passed static gliding up and settling as the needle springs to T.
  sweep: () => noiseBurst({ gain: 0.09, dur: 0.6, filter: 'bandpass', freq: 400, sweep: [2600, 1300], q: 4 }),
  // Score count-up: soft tick every 10 points.
  tick: () => tone({ freq: 2200, type: 'triangle', gain: 0.06, dur: 0.03, attack: 0.001 }),
  // LOCKED ON: 3-note rising arpeggio.
  chime: () => {
    [880, 1109, 1319].forEach((freq, i) => tone({ freq, type: 'triangle', gain: 0.14, dur: 0.32, delay: i * 0.09 }));
  },
  ding: () => tone({ freq: 1319, type: 'triangle', gain: 0.12, dur: 0.3 }),
  fizz: () => noiseBurst({ gain: 0.07, dur: 0.28, filter: 'highpass', freq: 2500 }),
  // Streak lamp: low clunk, 80 Hz, 60 ms.
  clunk: () => tone({ freq: 80, gain: 0.5, dur: 0.06, attack: 0.002 }),
};

export const play = (kind: SoundKind): void => SOUNDS[kind]();

const canVibrate = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

/**
 * navigator.vibrate where it exists (Android); silently ignored elsewhere.
 * Independent of the sound mute; off under prefers-reduced-motion (C1).
 */
export const buzz = (pattern: number | readonly number[]): void => {
  if (!hapticsEnabled({ canVibrate: canVibrate(), reducedMotion: prefersReducedMotion() })) return;
  try {
    navigator.vibrate(typeof pattern === 'number' ? pattern : [...pattern]);
  } catch {
    // blocked (e.g. no user activation in the iframe)
  }
};
