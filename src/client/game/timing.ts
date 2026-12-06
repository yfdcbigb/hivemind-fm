/**
 * Reveal choreography (design §5.5), in ms after the reveal mounts:
 * TUNING… (before submit returns) → needle springs to T → 20 bars rise with a
 * 25 ms stagger → score rolls 0 → points → signal bars fill (+ LOCKED ON shake).
 * Reduced motion skips all of it (instant cuts).
 */
export const TUNING_MS = 700;
/** The crowd needle starts its spring to T (CSS transition, 600 ms). */
export const SWEEP_START_MS = 60;
export const BARS_START_MS = 500;
export const BAR_STAGGER_MS = 25;
export const SCORE_START_MS = 1000;
export const SCORE_MS = 600;
export const SIGNAL_FILL_MS = 1600;
/** Per-bar delay for the signal-strength bars filling. */
export const SIGNAL_BAR_STEP_MS = 90;
export const LAMP_FLIP_MS = 1900;
