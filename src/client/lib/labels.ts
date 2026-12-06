/**
 * Dial marker label layout (design §6.4; V3-B wording: `CROWD 102.2`,
 * `GUESS 101.0`, `YOU 101.4`). Pure and DOM-free so it runs under `node --test`.
 *
 * Each marker is a vertical needle ("pole") that runs from the band to its
 * label. Labels live in horizontal lanes beside the band; lane 0 is the lane
 * farthest from the band, so a lane-0 pole is the longest and crosses every
 * other lane.
 * A label can sit centred on its pole or hang off it like a flag (`start` =
 * to the right of the pole, `end` = to the left).
 *
 * Markers without a label (e.g. the crowd-call needle while dragging) are
 * full-height poles that every label must avoid.
 *
 * The layout tries every combination (≤ 3 labels × 3 lanes × 3 sides = 729)
 * and keeps the cheapest: overlaps are forbidden (huge cost), then fewer
 * lanes, then centred over flagged. Ties keep the first combination in input
 * order, so the result is deterministic.
 *
 * Three wide labels in one stack can form a cycle with no clean layout (each
 * label must cover a neighbour's pole), so the dial splits them into two
 * regions (`dialLabels`): CROWD above the band, GUESS / YOU hanging
 * below it. Two labels in a region always have a clean layout.
 */
import { formatFm } from '../../shared/scoring.ts';
import { crowdTag } from '../../shared/copy.ts';
import { DIAL_W, xOf } from './dial.ts';

export type LabelAnchor = 'middle' | 'start' | 'end';

export type LabelInput = {
  id: string;
  /** Pole x in SVG units. */
  x: number;
  /** Label width in SVG units, or null for a pole without a label. */
  width: number | null;
  /**
   * Poles without a label only: the lowest lane index the bare pole reaches
   * (it crosses that lane and every higher-numbered one). Default −1 = all.
   */
  poleLane?: number;
};

export type LabelPlacement = {
  id: string;
  x: number;
  /** 0 = the lane farthest from the band; bare poles use `poleLane` (−1 = all lanes). */
  lane: number;
  anchor: LabelAnchor;
  /** Label box edges (equal to x for poles without a label). */
  left: number;
  right: number;
};

export type LabelLayoutOptions = {
  /** Usable horizontal range. */
  min: number;
  max: number;
  lanes: number;
  /** Gap between a flag label and its own pole. */
  gap: number;
  /** Clearance kept between labels and foreign poles / other labels. */
  margin: number;
};

export const DEFAULT_LABEL_OPTIONS: LabelLayoutOptions = {
  min: 0,
  max: 300,
  lanes: 3,
  gap: 3,
  margin: 3,
};

/**
 * Width estimate for an uppercase Archivo Black label (wide display face):
 * ~0.7 em per character plus horizontal padding on both sides.
 */
export const labelWidth = (text: string, fontSize: number, padX = 4): number =>
  Math.ceil(text.length * fontSize * 0.7 + 2 * padX);

const COST_CONFLICT = 1000;
const COST_LANE = 10;
const COST_FLAG = 3;

/** Candidate placements for one marker, cheapest first. */
const candidates = (m: LabelInput, o: LabelLayoutOptions): LabelPlacement[] => {
  if (m.width === null) {
    return [{ id: m.id, x: m.x, lane: m.poleLane ?? -1, anchor: 'middle', left: m.x, right: m.x }];
  }
  const w = m.width;
  const out: LabelPlacement[] = [];
  for (let lane = 0; lane < o.lanes; lane++) {
    const span = o.max - o.min;
    const left = w >= span ? o.min : Math.min(Math.max(m.x - w / 2, o.min), o.max - w);
    out.push({ id: m.id, x: m.x, lane, anchor: 'middle', left, right: left + w });
    const sl = m.x + o.gap;
    if (sl + w <= o.max) out.push({ id: m.id, x: m.x, lane, anchor: 'start', left: sl, right: sl + w });
    const er = m.x - o.gap;
    if (er - w >= o.min) out.push({ id: m.id, x: m.x, lane, anchor: 'end', left: er - w, right: er });
  }
  return out;
};

const hasLabel = (p: LabelPlacement): boolean => p.right > p.left;

/** True if `pole`'s needle passes through (or ends under) `label`'s box. */
const poleHitsLabel = (pole: LabelPlacement, label: LabelPlacement, margin: number): boolean =>
  hasLabel(label) &&
  pole.lane <= label.lane &&
  pole.x > label.left - margin &&
  pole.x < label.right + margin;

const labelsOverlap = (a: LabelPlacement, b: LabelPlacement, margin: number): boolean =>
  hasLabel(a) &&
  hasLabel(b) &&
  a.lane === b.lane &&
  a.left < b.right + margin &&
  b.left < a.right + margin;

/** Number of conflicting pairs (label/label overlaps + poles through labels). */
export const countConflicts = (placed: readonly LabelPlacement[], margin: number): number => {
  let n = 0;
  for (let i = 0; i < placed.length; i++) {
    for (let j = 0; j < placed.length; j++) {
      if (i === j) continue;
      const a = placed[i];
      const b = placed[j];
      if (!a || !b) continue;
      if (poleHitsLabel(a, b, margin)) n++;
      if (j > i && labelsOverlap(a, b, margin)) n++;
    }
  }
  return n;
};

const cost = (placed: readonly LabelPlacement[], margin: number): number => {
  let c = countConflicts(placed, margin) * COST_CONFLICT;
  for (const p of placed) {
    if (!hasLabel(p)) continue;
    c += p.lane * COST_LANE + (p.anchor === 'middle' ? 0 : COST_FLAG);
  }
  return c;
};

/** Lays out the labels (same order as `markers`). */
export const layoutLabels = (
  markers: readonly LabelInput[],
  options: Partial<LabelLayoutOptions> = {}
): LabelPlacement[] => {
  const o = { ...DEFAULT_LABEL_OPTIONS, ...options };
  const lists = markers.map((m) => candidates(m, o));
  let best: LabelPlacement[] = [];
  let bestCost = Infinity;
  const current: LabelPlacement[] = [];
  const walk = (i: number): void => {
    if (i === lists.length) {
      const c = cost(current, o.margin);
      if (c < bestCost) {
        bestCost = c;
        best = [...current];
      }
      return;
    }
    for (const cand of lists[i] ?? []) {
      current.push(cand);
      walk(i + 1);
      current.pop();
    }
  };
  walk(0);
  return best;
};

/** Number of label lanes actually used (0 if no labels). */
export const lanesUsed = (placed: readonly LabelPlacement[]): number =>
  placed.reduce((m, p) => (hasLabel(p) ? Math.max(m, p.lane + 1) : m), 0);

// ---------- the dial's markers (design §6.4) ----------

export type DialLabelMode = 'take' | 'call' | 'reveal' | 'static';
export type DialLabelKind = 'crowd' | 'call' | 'take';
export type DialRegion = 'above' | 'below';

export type DialLabel = LabelPlacement & {
  kind: DialLabelKind;
  region: DialRegion;
  /** Pill text, or null for a needle without a label. */
  text: string | null;
};

/** Label font size in SVG units (dial viewBox is DIAL_W wide). */
export const LABEL_FONT = 10.5;
export const LABEL_PAD_X = 4;
/** Lanes per region: CROWD needs one above; call + take need two below. */
export const LANES_ABOVE = 1;
export const LANES_BELOW = 2;

const DIAL_OPTS: LabelLayoutOptions = { min: 1, max: DIAL_W - 1, lanes: LANES_BELOW, gap: 3, margin: 3 };

type Item = LabelInput & { text: string | null };

const input = (kind: DialLabelKind, p: number, text: string | null): Item => ({
  id: kind,
  x: xOf(p),
  width: text === null ? null : labelWidth(text, LABEL_FONT, LABEL_PAD_X),
  text,
});

/** Lane next to the band in the region below it (the bare call needle stops there). */
export const NEAR_LANE = LANES_BELOW - 1;

const place = (
  region: DialRegion,
  items: readonly Item[],
  lanes: number
): DialLabel[] =>
  layoutLabels(items, { ...DIAL_OPTS, lanes }).map((p, i) => {
    const item = items[i];
    const kind: DialLabelKind = p.id === 'crowd' ? 'crowd' : p.id === 'call' ? 'call' : 'take';
    return { ...p, kind, region, text: item ? item.text : null };
  });

/**
 * Pill texts: `YOU 101.4`, `GUESS 101.0`, `CROWD 102.2` (V3-B: the guess
 * label no longer contains "YOU", so the two player markers read apart).
 * The crowd pill reads `EST. 99.7` while the crowd is mostly the house
 * estimate (`n` real players < 20, V3-A); without `n` it says CROWD.
 */
export const pillText = (kind: DialLabelKind, p: number, n: number | null = null): string => {
  const tag = kind === 'take' ? 'YOU' : kind === 'call' ? 'GUESS' : n === null ? 'CROWD' : crowdTag(n);
  return `${tag} ${formatFm(p)}`;
};

export type MarkerShape = 'round' | 'diamond' | 'none';

export type MarkerStyle = {
  /** CSS colour of the needle and pill. */
  color: string;
  /** Pill text colour. */
  text: string;
  /** Head drawn where the needle crosses the band. */
  shape: MarkerShape;
  /** Pill corner radius (SVG units): capsule for YOU, square for GUESS. */
  pillRx: number;
  /** Dashed cream stripe down the needle (GUESS only). */
  dashed: boolean;
};

/**
 * V3-B #5: the blue opinion marker and the red guess marker differ in colour
 * AND in shape, label and line pattern, so they read apart without colour
 * vision: YOU = round pin, capsule pill, solid needle; GUESS = diamond, square
 * pill, dashed needle.
 */
export const MARKER_STYLE: Record<DialLabelKind, MarkerStyle> = {
  take: { color: 'var(--take)', text: 'var(--face)', shape: 'round', pillRx: 6.5, dashed: false },
  call: { color: 'var(--needle)', text: 'var(--ink)', shape: 'diamond', pillRx: 0, dashed: true },
  crowd: { color: 'var(--signal)', text: 'var(--ink)', shape: 'none', pillRx: 3, dashed: false },
};

/**
 * Marker labels for the dial in each mode:
 * - `static`: none.
 * - `take`: only `YOU 101.4`, above the band on the blue needle (V3-B #5:
 *   step 1 shows no red marker at all).
 * - `call`: `GUESS 101.0` above the band on the red needle, `YOU 101.4`
 *   below it. Below the band the red needle is a bare pole reaching the lane
 *   next to the band, so the YOU label hangs in the far lane or flips sides to
 *   dodge it.
 * - `reveal`: `CROWD 102.2` above the band; `GUESS 101.0` and `YOU 101.4`
 *   below it.
 */
export const dialLabels = (
  mode: DialLabelMode,
  take: number,
  call: number,
  t: number | null,
  /** Real players behind T (null = unknown → `CROWD`). */
  n: number | null = null
): DialLabel[] => {
  const takeText = pillText('take', take);
  if (mode === 'take') return place('above', [input('take', take, takeText)], LANES_ABOVE);
  if (mode === 'call') {
    const needle: Item = { ...input('call', call, null), poleLane: NEAR_LANE };
    return [
      ...place('above', [input('call', call, pillText('call', call))], LANES_ABOVE),
      ...place('below', [input('take', take, takeText), needle], LANES_BELOW),
    ];
  }
  if (mode === 'reveal' && t !== null) {
    return [
      ...place('above', [input('crowd', t, pillText('crowd', t, n))], LANES_ABOVE),
      ...place(
        'below',
        [input('call', call, pillText('call', call)), input('take', take, takeText)],
        LANES_BELOW
      ),
    ];
  }
  return [];
};
