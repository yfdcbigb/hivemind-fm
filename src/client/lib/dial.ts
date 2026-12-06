/**
 * Dial geometry and input mapping (design §3.1, §6.3). Pure and DOM-free so it
 * runs under `node --test`.
 *
 * The band is drawn in an SVG whose viewBox is DIAL_W wide. Grid units 0..200
 * (88.0..108.0 FM) map linearly onto [DIAL_PAD, DIAL_W − DIAL_PAD].
 */
import { BIN_COUNT, CENTER, GRID_MAX, clampGrid } from '../../shared/scoring.ts';

/** SVG viewBox width shared by the dial and the signal chart (so bins line up). */
export const DIAL_W = 300;
/** Horizontal padding so the needle stays visible at 88.0 and 108.0. */
export const DIAL_PAD = 18;
/** Usable band width in SVG units. */
export const BAND_W = DIAL_W - 2 * DIAL_PAD;

/** Grid position → SVG x. */
export const xOf = (p: number): number => DIAL_PAD + (clampGrid(p) / GRID_MAX) * BAND_W;

/** Grid position → 0..100 % across the band (for CSS-positioned markers). */
export const pctOf = (p: number): number => (clampGrid(p) / GRID_MAX) * 100;

/**
 * Pointer x (client pixels) → grid position, given the band element's
 * bounding box. The element is assumed to render the full viewBox width.
 */
export const posFromClientX = (
  clientX: number,
  rectLeft: number,
  rectWidth: number
): number => {
  if (!(rectWidth > 0)) return CENTER;
  const svgX = ((clientX - rectLeft) / rectWidth) * DIAL_W;
  return clampGrid(((svgX - DIAL_PAD) / BAND_W) * GRID_MAX);
};

/** One step = 0.1 MHz; a big step (Shift+Arrow, PageUp/PageDown) = 1.0 MHz. */
export const SMALL_STEP = 1;
export const BIG_STEP = 10;

/**
 * Keyboard input → new grid position, or null if the key isn't handled.
 * Arrows ±0.1 MHz (±1.0 with Shift), PageUp/PageDown ±1.0, Home/End = ends.
 */
export const valueForKey = (value: number, key: string, shift: boolean): number | null => {
  const step = shift ? BIG_STEP : SMALL_STEP;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampGrid(value - step);
    case 'ArrowRight':
    case 'ArrowUp':
      return clampGrid(value + step);
    case 'PageUp':
      return clampGrid(value + BIG_STEP);
    case 'PageDown':
      return clampGrid(value - BIG_STEP);
    case 'Home':
      return 0;
    case 'End':
      return GRID_MAX;
    default:
      return null;
  }
};

export type Tick = { p: number; major: boolean; label: string | null };

/** Minor tick every 1 MHz, major every 2 MHz; numbers only at 88, 98, 108 (§6.3). */
export const ticks = (): Tick[] => {
  const out: Tick[] = [];
  for (let p = 0; p <= GRID_MAX; p += 10) {
    const label = p === 0 ? '88' : p === CENTER ? '98' : p === GRID_MAX ? '108' : null;
    out.push({ p, major: p % 20 === 0, label });
  }
  return out;
};

/** Width of one 1 MHz histogram bin in SVG units. */
export const BIN_W = BAND_W / BIN_COUNT;

/** Left SVG x of histogram bin i (bin i covers grid 10i..10i+9). */
export const binX = (i: number): number => DIAL_PAD + i * BIN_W;

/** Tuning-knob rotation in degrees for a grid position: −135° at 88.0, +135° at 108.0. */
export const knobAngle = (p: number): number => -135 + (clampGrid(p) / GRID_MAX) * 270;

/** Minimum distance (grid units = 0.1 MHz) between the step-2 needle start and the YOU pin. */
export const GUESS_START_GAP = 40;

/**
 * Where the red "your guess" needle starts in step 2 (M2-C). Never on top of
 * the blue YOU pin, so it is obvious there is something to drag: the centre,
 * or, when the opinion is within 4 MHz of the centre, 4 MHz from the opinion
 * on the other side of it (towards and past the centre).
 */
export const guessStart = (opinion: number): number => {
  const p = clampGrid(opinion);
  if (Math.abs(p - CENTER) >= GUESS_START_GAP) return CENTER;
  return p >= CENTER ? p - GUESS_START_GAP : p + GUESS_START_GAP;
};
