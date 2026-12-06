/**
 * Plain-English player copy (M2-C clarity pass). Pure, DOM-free, shared by the
 * client (reveal, end card) and the server (pinned comment, share text).
 *
 * Rule: plain words first ("your opinion", "your guess for the crowd"),
 * radio flavour second (smaller, optional).
 */
import {
  type Band,
  type Lean,
  formatFm,
  houseWeight,
  isEstimate,
  leanOf,
  offMhz,
} from './scoring.ts';

/** Plain score label per band (the radio band name stays as small flavour text). */
export const BAND_LABEL: Record<Band, string> = {
  'LOCKED ON': 'Spot on!',
  'CLEAR SIGNAL': 'Very close',
  'SOME STATIC': 'Close',
  'HEAVY STATIC': 'Not quite',
  'DEAD AIR': 'Way off',
};

export const bandLabel = (b: Band): string => BAND_LABEL[b];

/** Player count under which the crowd is "tiny" (said honestly on the reveal). */
export const TINY_CROWD_N = 5;

// ---------- house estimate vs real players (V3-A P0-1) ----------

/** Marker / readout tag for the crowd value: `EST.` while n < 20 real players, else `CROWD`. */
export const crowdTag = (n: number): 'EST.' | 'CROWD' => (isEstimate(n) ? 'EST.' : 'CROWD');

/** `EST. 99.7` / `CROWD 102.2` */
export const crowdMarker = (t: number, n: number): string => `${crowdTag(n)} ${formatFm(t)}`;

/** `1 real player` / `3 real players` */
export const realPlayers = (n: number): string => `${n} real ${n === 1 ? 'player' : 'players'}`;

/** House share of the blend in whole percent, from the scoring code (k / (k + n)). */
export const housePct = (n: number): number => Math.round(houseWeight(n) * 100);

/**
 * Honest line with the real numbers, shown under the chart header while the
 * crowd value is an estimate (C1 compact legend):
 * `1 real player + house estimate 91%`. Null once n ≥ 20.
 */
export const estimateLine = (n: number): string | null =>
  isEstimate(n) ? `${realPlayers(n)} + house estimate ${housePct(n)}%` : null;

/**
 * Where the crowd value stands, lower-case, for use inside a sentence:
 * - real crowd: `the crowd landed at 103.0` / `the crowd is at 102.2 so far`
 * - estimate:   `the expected crowd landed at 99.7` / `the expected crowd is at 99.7 for now`
 */
export const crowdIsAt = (t: number, n: number, live: boolean): string => {
  const v = formatFm(t);
  if (isEstimate(n)) {
    return live ? `the expected crowd is at ${v} for now` : `the expected crowd landed at ${v}`;
  }
  return live ? `the crowd is at ${v} so far` : `the crowd landed at ${v}`;
};

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Lead sentence of the reveal:
 * `You guessed the crowd at 95.6. The crowd landed at 99.7. Off by 4.1.`
 * Live: `… The crowd is at 99.7 so far. …`. While the crowd is an estimate
 * (n < 20 real players): `… The expected crowd is at 99.7 for now. …`.
 */
export const revealSentence = (call: number, t: number, live: boolean, n: number): string => {
  const guess = `You guessed the crowd at ${formatFm(call)}.`;
  const crowd = `${cap(crowdIsAt(t, n, live))}.`;
  const d = offMhz(call, t);
  const off = d === 0 ? 'Exactly right!' : `Off by ${d.toFixed(1)}.`;
  return `${guess} ${crowd} ${off}`;
};

const poleOf = (lean: Lean, poleA: string, poleB: string): string =>
  lean === 'A' ? poleA : poleB;

/**
 * Your opinion vs the crowd in plain words:
 * `You lean Sad leftovers; most people lean Elite breakfast.`
 * `You and most people both lean Elite breakfast.`
 * While the crowd is an estimate (n < 20 real players) it never says "most
 * people": `You lean Sad leftovers. Expected crowd leans Elite breakfast.`
 */
export const contrastLine = (
  take: number,
  t: number,
  poleA: string,
  poleB: string,
  n: number
): string => {
  const you = leanOf(take);
  const crowd = leanOf(t);
  if (isEstimate(n)) {
    if (you === crowd) {
      if (you === 'centre') return 'You and the expected crowd are both right in the middle.';
      return `You and the expected crowd both lean ${poleOf(you, poleA, poleB)}.`;
    }
    const youText = you === 'centre' ? "You're right in the middle." : `You lean ${poleOf(you, poleA, poleB)}.`;
    const themText =
      crowd === 'centre'
        ? 'Expected crowd is right in the middle.'
        : `Expected crowd leans ${poleOf(crowd, poleA, poleB)}.`;
    return `${youText} ${themText}`;
  }
  if (you === crowd) {
    if (you === 'centre') return 'You and most people are both right in the middle.';
    return `You and most people both lean ${poleOf(you, poleA, poleB)}.`;
  }
  const youText = you === 'centre' ? "You're right in the middle" : `You lean ${poleOf(you, poleA, poleB)}`;
  const themText =
    crowd === 'centre' ? 'most people are right in the middle' : `most people lean ${poleOf(crowd, poleA, poleB)}`;
  return `${youText}; ${themText}.`;
};

/** The striped-bars explainer shows while the house estimate is ≥ 10 % of the weight. */
export const HOUSE_NOTE_MIN = 0.1;

/**
 * V3-B #7: ONE dismissible hint line on the reveal (it merges the old
 * tiny-crowd note and the striped-bars note). Null once neither applies.
 * - house estimate still ≥ 10 %: `Striped bars = our starting guess. They fade as real players join.`
 * - plus a live on-air day with < 5 real players: `… Check back later today.`
 */
export const revealHint = (n: number, live: boolean): string | null => {
  if (houseWeight(n) < HOUSE_NOTE_MIN) return null;
  const base = 'Striped bars = our starting guess. They fade as real players join.';
  return live && n < TINY_CROWD_N ? `${base} Check back later today.` : base;
};

/** `leans Delicacy` / `right in the middle` (poles as given, not upper-cased). */
export const leanPlain = (p: number, poleA: string, poleB: string): string => {
  const lean = leanOf(p);
  return lean === 'centre' ? 'right in the middle' : `leans ${poleOf(lean, poleA, poleB)}`;
};

/** Placeholder for the optional "why?" box, built from the player's own lean. */
export const whyPlaceholder = (take: number, poleA: string, poleB: string): string => {
  const lean = leanOf(take);
  if (lean === 'centre') return 'e.g. "honestly, it depends on the day"';
  return `e.g. "${poleOf(lean, poleA, poleB)}, no contest"`;
};
