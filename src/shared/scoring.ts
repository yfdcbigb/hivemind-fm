/**
 * Scoring (design §3). Pure functions.
 * Grid: integer p ∈ 0..200, FM = 88.0 + p/10. Pole A = 0 (88.0), pole B = 200 (108.0).
 */

export const GRID_MAX = 200;
export const GRID_SIZE = GRID_MAX + 1;
export const CENTER = 100;
/** Seed votes for the house estimate (§3.2). */
export const HOUSE_K = 10;
/** Number of 1 MHz bins in the CROWD SIGNAL chart. */
export const BIN_COUNT = 20;
/** Percentiles are hidden below this many real takes (§3.5). */
export const PERCENTILE_MIN_N = 5;
/** Listener pins (dots) are drawn while n is below this (§6.4). */
export const PINS_MAX_N = 20;
/** Readout says "dead centre" within ±0.4 MHz (§6.3). */
export const DEAD_CENTRE = 4;

// ---------- units ----------

export const isGridPos = (p: unknown): p is number =>
  typeof p === 'number' && Number.isInteger(p) && p >= 0 && p <= GRID_MAX;

/** Clamp any finite number to the nearest grid step 0..200. */
export const clampGrid = (p: number): number =>
  Math.min(GRID_MAX, Math.max(0, Math.round(p)));

/** Grid position → MHz (number). */
export const toMhz = (p: number): number => (880 + p) / 10;

/** Grid position → `101.4` (always one decimal). */
export const formatFm = (p: number): string => toMhz(p).toFixed(1);

/** MHz → grid position (rounded, clamped). */
export const fromMhz = (mhz: number): number => clampGrid(mhz * 10 - 880);

export type Prior = { mu: number; sigma: number };

/** Lean % toward pole B (mean, sd) → grid prior: μ0 = 2·mean, σ0 = 2·sd (§3.1). */
export const priorFromLean = (meanPct: number, sdPct: number): Prior => ({
  mu: 2 * meanPct,
  sigma: 2 * sdPct,
});

export type Lean = 'A' | 'B' | 'centre';

export const leanOf = (p: number): Lean =>
  Math.abs(p - CENTER) <= DEAD_CENTRE ? 'centre' : p < CENTER ? 'A' : 'B';

/** `leans DELICACY` / `dead centre` (pole text is passed through as given). */
export const leanText = (p: number, poleA: string, poleB: string): string => {
  const lean = leanOf(p);
  if (lean === 'centre') return 'dead centre';
  return `leans ${lean === 'A' ? poleA : poleB}`;
};

/** `101.4 FM · leans DELICACY` / `98.0 FM · dead centre` (§6.3). */
export const readout = (p: number, poleA: string, poleB: string): string =>
  `${formatFm(p)} FM · ${leanText(p, poleA.toUpperCase(), poleB.toUpperCase())}`;

// ---------- histogram helpers ----------

/** An empty dense histogram (201 zeros). */
export const emptyHist = (): number[] => new Array<number>(GRID_SIZE).fill(0);

/** Redis hash `{ "134": "3" }` → dense histogram. Ignores junk fields. */
export const histFromHash = (hash: Record<string, string>): number[] => {
  const hist = emptyHist();
  for (const [field, value] of Object.entries(hash)) {
    const p = Number(field);
    const count = Number(value);
    if (isGridPos(p) && Number.isFinite(count) && count > 0) {
      hist[p] = (hist[p] ?? 0) + Math.floor(count);
    }
  }
  return hist;
};

/** Dense histogram from a list of grid positions. */
export const histFromTakes = (takes: readonly number[]): number[] => {
  const hist = emptyHist();
  for (const t of takes) {
    if (isGridPos(t)) hist[t] = (hist[t] ?? 0) + 1;
  }
  return hist;
};

export const histTotal = (hist: readonly number[]): number =>
  hist.reduce((sum, c) => sum + c, 0);

// ---------- crowd target T (§3.2) ----------

/** Truncated, discretised normal over 0..200, normalised so Σ = 1. */
export const priorPmf = (mu: number, sigma: number): number[] => {
  const s = Math.max(sigma, 1e-6);
  const raw: number[] = [];
  let z = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    const v = Math.exp(-((x - mu) ** 2) / (2 * s * s));
    raw.push(v);
    z += v;
  }
  return raw.map((v) => v / z);
};

/**
 * Weighted median of `H_real + k·p0`: the smallest x with
 * Σ_{y ≤ x} H_blend[y] ≥ W/2, where W = n + k.
 */
export const blendMedian = (
  hist: readonly number[],
  prior: Prior,
  k: number = HOUSE_K
): number => {
  const p0 = priorPmf(prior.mu, prior.sigma);
  const n = histTotal(hist);
  const half = (n + k) / 2;
  let cum = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    cum += (hist[x] ?? 0) + k * (p0[x] ?? 0);
    // Small epsilon so float noise in Σ k·p0 can't skip an exact tie.
    if (cum >= half - 1e-9) return x;
  }
  return GRID_MAX;
};

/** k / (k + n): the share of the house estimate in T (§3.2). */
export const houseWeight = (n: number, k: number = HOUSE_K): number =>
  k / (k + n);

/**
 * Below this many real players the crowd value is mostly the house estimate,
 * so the UI calls it an estimate (`EST. 99.7`, "Expected crowd…", V3-A P0-1).
 */
export const EST_THRESHOLD = 20;

/** True while the crowd value should be labelled an estimate (n real players < 20). */
export const isEstimate = (n: number): boolean => n < EST_THRESHOLD;

/** Plain median of the real takes in grid units (lower median for even n), or null. */
export const realMedian = (hist: readonly number[]): number | null => {
  const n = histTotal(hist);
  if (n === 0) return null;
  const half = n / 2;
  let cum = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    cum += hist[x] ?? 0;
    if (cum >= half) return x;
  }
  return GRID_MAX;
};

// ---------- points (§3.3) ----------

export type Band =
  | 'LOCKED ON'
  | 'CLEAR SIGNAL'
  | 'SOME STATIC'
  | 'HEAVY STATIC'
  | 'DEAD AIR';

/** |call − T| in grid steps (tenths of a MHz). */
export const offSteps = (call: number, t: number): number => Math.abs(call - t);

/** d = |call − T| / 10 MHz (one decimal, exact for integer inputs). */
export const offMhz = (call: number, t: number): number =>
  offSteps(call, t) / 10;

/** Width of the bell curve: points = 100 · e^(−d²/CURVE_DIV). */
export const CURVE_DIV = 8;
/** Floor for a "reasonable miss" (design §3.3 V3-A). */
export const MISS_FLOOR = 8;
/** The floor applies while d ≤ this many MHz; beyond it the score is 0. */
export const MISS_CUTOFF_MHZ = 6;

/** Raw curve value 100 · e^(−d²/8) before rounding and the floor (d in MHz). */
export const curve = (d: number): number => 100 * Math.exp(-(d * d) / CURVE_DIV);

/**
 * Points for a miss of `steps` tenths of a MHz (design §3.3, V3-A kinder curve):
 * flat near the target, steep in the middle, then a floor:
 * - d ≤ 6 MHz: max(8, round(100 · e^(−d²/8)))
 * - d > 6 MHz: 0 ("Way off")
 */
export const pointsForSteps = (steps: number): number => {
  const s = Math.abs(steps);
  if (s > MISS_CUTOFF_MHZ * 10) return 0;
  // d² / 8 = steps² / 800, computed on integers so it's exact before exp.
  return Math.max(MISS_FLOOR, Math.round(100 * Math.exp(-(s * s) / (100 * CURVE_DIV))));
};

/** points(call, T) with the curve above. Used for live, final and leaderboard scores. */
export const points = (call: number, t: number): number =>
  pointsForSteps(offSteps(call, t));

/** Band thresholds (points) matched to the curve: d ≤ 0.5 / ≤ 1.0 / ≤ 2.0 / ≤ 6.0 / beyond. */
export const BAND_MIN = {
  'LOCKED ON': 97,
  'CLEAR SIGNAL': 88,
  'SOME STATIC': 60,
  'HEAVY STATIC': 1,
} as const;

export const band = (pts: number): Band => {
  if (pts >= BAND_MIN['LOCKED ON']) return 'LOCKED ON';
  if (pts >= BAND_MIN['CLEAR SIGNAL']) return 'CLEAR SIGNAL';
  if (pts >= BAND_MIN['SOME STATIC']) return 'SOME STATIC';
  if (pts >= BAND_MIN['HEAVY STATIC']) return 'HEAVY STATIC';
  return 'DEAD AIR';
};

/** "Great guess" threshold for the stats tile (final ≥ 80 ⇔ d ≤ 1.3 MHz). */
export const GREAT_GUESS_MIN = 80;

/** Signal bars = ceil(points / 20), 0..5. */
export const signalBars = (pts: number): number =>
  Math.min(5, Math.max(0, Math.ceil(pts / 20)));

export type FormulaKind = 'curve' | 'floor' | 'cutoff';

export type Formula = {
  /** d in MHz, e.g. 1.2 */
  offMhz: number;
  /** `1.2` */
  offText: string;
  /** Which branch scored: the curve, the reasonable-miss floor, or beyond the cut-off. */
  kind: FormulaKind;
  points: number;
  /** `100 × e^(−1.2²/8) = 84`, `… → floor 8`, or `off by more than 6 MHz → 0` */
  text: string;
};

/** The score formula filled in with the real numbers (§2 step 4, §6.4). */
export const formula = (call: number, t: number): Formula => {
  const steps = offSteps(call, t);
  const d = steps / 10;
  const offText = d.toFixed(1);
  const pts = pointsForSteps(steps);
  const expr = `100 × e^(−${offText}²/${CURVE_DIV})`;
  let kind: FormulaKind;
  let text: string;
  if (d > MISS_CUTOFF_MHZ) {
    kind = 'cutoff';
    text = `off by more than ${MISS_CUTOFF_MHZ} MHz → 0`;
  } else if (Math.round(curve(d)) < MISS_FLOOR) {
    kind = 'floor';
    text = `${expr} < ${MISS_FLOOR} → ${MISS_FLOOR} (floor)`;
  } else {
    kind = 'curve';
    text = `${expr} = ${pts}`;
  }
  return { offMhz: d, offText, kind, points: pts, text };
};

// ---------- provisional score range (V3-B #2) ----------

/**
 * Spread of the opinions behind T: the weighted standard deviation (grid
 * steps) of the blend `H_real + k·p0` that the median is taken over.
 */
export const blendSpread = (
  hist: readonly number[],
  prior: Prior,
  k: number = HOUSE_K
): number => {
  const p0 = priorPmf(prior.mu, prior.sigma);
  let w = 0;
  let sum = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    const v = (hist[x] ?? 0) + k * (p0[x] ?? 0);
    w += v;
    sum += v * x;
  }
  if (w <= 0) return 0;
  const mean = sum / w;
  let sq = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    const v = (hist[x] ?? 0) + k * (p0[x] ?? 0);
    sq += v * (x - mean) ** 2;
  }
  return Math.sqrt(sq / w);
};

/** Standard error of a sample median ≈ √(π/2) · σ / √N. */
export const MEDIAN_SE_FACTOR = Math.sqrt(Math.PI / 2);
/** The range never claims T is pinned tighter than ±0.2 MHz while the day is live. */
export const DRIFT_MIN_STEPS = 2;

/**
 * How far the crowd value T may plausibly still move before the close, in
 * grid steps (documented rule, design §3.4): one standard error of the blend
 * median, `√(π/2) · spread / √(n + k)`, rounded, at least 0.2 MHz. With the
 * §3.2 example prior (98.0 FM, sd 4 MHz) that is ±1.5 MHz with no real
 * players, ±0.6 MHz at n = 30 and the 0.2 MHz floor from a few hundred.
 */
export const driftSteps = (spread: number, n: number, k: number = HOUSE_K): number =>
  Math.max(DRIFT_MIN_STEPS, Math.round((MEDIAN_SE_FACTOR * spread) / Math.sqrt(Math.max(0, n) + k)));

export type ScoreRange = {
  /** Score if T moves `driftMhz` away from the guess. */
  lo: number;
  /** Score if T moves up to `driftMhz` toward the guess. */
  hi: number;
  /** How far T may plausibly still move (MHz). */
  driftMhz: number;
};

/**
 * Likely final score range while live: the score at every T' within
 * ±`drift` steps of T (clamped to the band). Always contains points(call, T).
 */
export const scoreRange = (call: number, t: number, drift: number): ScoreRange => {
  const a = Math.max(0, t - drift);
  const b = Math.min(GRID_MAX, t + drift);
  const nearest = Math.min(Math.max(call, a), b);
  return {
    lo: Math.min(points(call, a), points(call, b)),
    hi: points(call, nearest),
    driftMhz: drift / 10,
  };
};

/** Range for a live play from the raw takes (what the server sends as `PlayResult.range`). */
export const liveScoreRange = (
  call: number,
  t: number,
  hist: readonly number[],
  prior: Prior,
  k: number = HOUSE_K
): ScoreRange => scoreRange(call, t, driftSteps(blendSpread(hist, prior, k), histTotal(hist), k));

// ---------- take percentile (§3.5) ----------

/**
 * Share of other listeners whose take is below yours (ties count half):
 * `(#below + 0.5·#ties excluding you) / (n − 1)` when your take is in `hist`.
 * With `selfIncluded = false` (replays) the denominator is n.
 * Returns null when n < 5 (percentiles hidden).
 */
export const percentile = (
  hist: readonly number[],
  take: number,
  selfIncluded = true
): number | null => {
  const n = histTotal(hist);
  if (n < PERCENTILE_MIN_N) return null;
  let below = 0;
  for (let x = 0; x < take; x++) below += hist[x] ?? 0;
  const tiesRaw = hist[take] ?? 0;
  const ties = selfIncluded ? Math.max(0, tiesRaw - 1) : tiesRaw;
  const others = selfIncluded ? n - 1 : n;
  if (others <= 0) return null;
  return (below + 0.5 * ties) / others;
};

/**
 * "further than X% of listeners" toward the side you lean to:
 * pct for pole B, 1 − pct for pole A. Null when hidden or dead centre.
 */
export const furtherThan = (pct: number | null, take: number): number | null => {
  if (pct === null) return null;
  const lean = leanOf(take);
  if (lean === 'centre') return null;
  return lean === 'B' ? pct : 1 - pct;
};

/**
 * Exact counts behind the contrarian line (C1), relative to the pole you lean
 * to, over the OTHER real players (you are left out when `selfIncluded`):
 * - `stronger`: further toward your pole than you;
 * - `tied`: on exactly your take;
 * - `sameSide`: leaning your pole at all (dead centre does not count).
 * Null when hidden (n < 5, like the percentile), when you are dead centre, or
 * when nobody else has played.
 */
export type SideCounts = { others: number; stronger: number; tied: number; sameSide: number };

export const sideCounts = (
  hist: readonly number[],
  take: number,
  selfIncluded = true
): SideCounts | null => {
  const n = histTotal(hist);
  if (n < PERCENTILE_MIN_N) return null;
  const lean = leanOf(take);
  if (lean === 'centre') return null;
  const self = selfIncluded ? 1 : 0;
  const others = n - self;
  if (others <= 0) return null;
  let stronger = 0;
  let sameSide = 0;
  for (let x = 0; x <= GRID_MAX; x++) {
    const c = hist[x] ?? 0;
    if (c === 0) continue;
    if (lean === 'B' ? x > take : x < take) stronger += c;
    if (leanOf(x) === lean) sameSide += c;
  }
  const tied = Math.max(0, (hist[take] ?? 0) - self);
  return { others, stronger, tied, sameSide: Math.max(0, sameSide - self) };
};

// ---------- histogram bins (§6.4) ----------

export type HistBin = { real: number; house: number };

/**
 * 20 bins of 1 MHz (10 grid steps). Bin i covers p ∈ [10i, 10i+9];
 * p = 200 (108.0) falls into the last bin. `house` = k·Σ p0 in the bin.
 */
export const histogramBars = (
  hist: readonly number[],
  prior: Prior,
  k: number = HOUSE_K
): HistBin[] => {
  const p0 = priorPmf(prior.mu, prior.sigma);
  const bins: HistBin[] = Array.from({ length: BIN_COUNT }, () => ({
    real: 0,
    house: 0,
  }));
  for (let x = 0; x <= GRID_MAX; x++) {
    const bin = bins[Math.min(BIN_COUNT - 1, Math.floor(x / 10))];
    if (!bin) continue;
    bin.real += hist[x] ?? 0;
    bin.house += k * (p0[x] ?? 0);
  }
  return bins.map((b) => ({ real: b.real, house: round4(b.house) }));
};

/** Sorted list of every real take, for listener pins while n < 20; else null. */
export const listenerPins = (hist: readonly number[]): number[] | null => {
  if (histTotal(hist) >= PINS_MAX_N) return null;
  const pins: number[] = [];
  for (let x = 0; x <= GRID_MAX; x++) {
    for (let i = 0; i < (hist[x] ?? 0); i++) pins.push(x);
  }
  return pins;
};

export const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

// ---------- guesses layer (V3-B #9) ----------

/** The "where players guessed the crowd" layer is shown from this many real players. */
export const GUESS_LAYER_MIN_N = 5;

/**
 * 20 bins of 1 MHz with the number of real crowd guesses (calls) in each,
 * binned like `histogramBars` (p = 200 falls into the last bin).
 */
export const guessBins = (callHist: readonly number[]): number[] => {
  const bins = new Array<number>(BIN_COUNT).fill(0);
  for (let x = 0; x <= GRID_MAX; x++) {
    const i = Math.min(BIN_COUNT - 1, Math.floor(x / 10));
    bins[i] = (bins[i] ?? 0) + (callHist[x] ?? 0);
  }
  return bins;
};

// ---------- final standing (V3-B #8) ----------

export type FinalRank = {
  /** 1 + number of players with a strictly higher final score (ties share the better rank). */
  rank: number;
  /** Ranked (on-air) players that day. */
  of: number;
  /** ceil(100 · rank / of), at least 1: `top 12%`. */
  topPct: number;
};

/** `top Y%` needs at least this many ranked players (else `#2 of 3`). */
export const TOP_PCT_MIN_N = 5;

/** Final scores → counts per score, `{ "84": 3, "61": 1 }` (stored with the closed day). */
export const finalsCounts = (finals: readonly number[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const f of finals) {
    if (!Number.isInteger(f) || f < 0 || f > 100) continue;
    const k = String(f);
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
};

/**
 * Your standing among the day's final scores. Null if nobody is ranked or
 * your score is not among them (e.g. a practice play).
 */
export const finalRank = (
  counts: Readonly<Record<string, number>>,
  mine: number
): FinalRank | null => {
  let of = 0;
  let higher = 0;
  let same = 0;
  for (const [k, v] of Object.entries(counts)) {
    const p = Number(k);
    if (!Number.isFinite(p) || !(v > 0)) continue;
    of += v;
    if (p > mine) higher += v;
    else if (p === mine) same += v;
  }
  if (of === 0 || same === 0) return null;
  const rank = higher + 1;
  return { rank, of, topPct: Math.max(1, Math.ceil((100 * rank) / of)) };
};
