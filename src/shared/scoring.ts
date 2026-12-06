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

/** points = max(0, 100 − 2·|call − T|) = max(0, 100 − 20·d). */
export const points = (call: number, t: number): number =>
  Math.max(0, 100 - 2 * offSteps(call, t));

export const band = (pts: number): Band => {
  if (pts >= 96) return 'LOCKED ON';
  if (pts >= 80) return 'CLEAR SIGNAL';
  if (pts >= 50) return 'SOME STATIC';
  if (pts >= 1) return 'HEAVY STATIC';
  return 'DEAD AIR';
};

/** Signal bars = ceil(points / 20), 0..5. */
export const signalBars = (pts: number): number =>
  Math.min(5, Math.max(0, Math.ceil(pts / 20)));

/** `▮▮▮▮▯` for 4 bars. */
export const barsText = (bars: number): string =>
  '▮'.repeat(bars) + '▯'.repeat(Math.max(0, 5 - bars));

export type Formula = {
  /** d in MHz, e.g. 1.2 */
  offMhz: number;
  /** `1.2` */
  offText: string;
  /** Raw 100 − 20·d before the floor at 0 (may be negative). */
  raw: number;
  points: number;
  /** `100 − 20 × 1.2 = 76`, or `100 − 20 × 7.2 < 0 → 0` */
  text: string;
};

/** The score formula filled in with the real numbers (§2 step 4, §6.4). */
export const formula = (call: number, t: number): Formula => {
  const steps = offSteps(call, t);
  const d = steps / 10;
  const offText = d.toFixed(1);
  const raw = 100 - 2 * steps;
  const pts = Math.max(0, raw);
  const text =
    raw >= 0
      ? `100 − 20 × ${offText} = ${pts}`
      : `100 − 20 × ${offText} < 0 → 0`;
  return { offMhz: d, offText, raw, points: pts, text };
};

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
