/**
 * Plain-English player copy (M2-C clarity pass). Pure, DOM-free, shared by the
 * client (reveal, end card) and the server (pinned comment, share text).
 *
 * Rule: plain words first ("your opinion", "your guess for the crowd"),
 * radio flavour second (smaller, optional).
 */
import { type Band, type Lean, formatFm, leanOf, offMhz } from './scoring.ts';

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

/**
 * Lead sentence of the reveal:
 * `You guessed the crowd at 95.6. The crowd actually landed at 99.7. Off by 4.1.`
 * While the day is live the crowd can still move, so it says "(so far)".
 */
export const revealSentence = (call: number, t: number, live: boolean): string => {
  const guess = `You guessed the crowd at ${formatFm(call)}.`;
  const crowd = `The crowd actually landed at ${formatFm(t)}${live ? ' (so far)' : ''}.`;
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
 * With a tiny crowd it says "the crowd so far" instead of "most people"
 * (the house estimate is still a big part of it).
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
  const tiny = n < TINY_CROWD_N;
  const them = tiny ? 'the crowd so far' : 'most people';
  if (you === crowd) {
    if (you === 'centre') return `You and ${them} are both right in the middle.`;
    return `You and ${them} both lean ${poleOf(you, poleA, poleB)}.`;
  }
  const youText = you === 'centre' ? "You're right in the middle" : `You lean ${poleOf(you, poleA, poleB)}`;
  const themText =
    crowd === 'centre'
      ? `${them} ${tiny ? 'is' : 'are'} right in the middle`
      : `${them} ${tiny ? 'leans' : 'lean'} ${poleOf(crowd, poleA, poleB)}`;
  return `${youText}; ${themText}.`;
};

/** Shown on a live reveal while fewer than TINY_CROWD_N real players have played. */
export const tinyCrowdNote = (n: number, live: boolean): string | null =>
  live && n < TINY_CROWD_N
    ? "You're one of the first listeners. Check back later today to see how the room moved."
    : null;

/** One plain line about the house estimate, only while it still matters (≥ 10 %). */
export const houseNote = (houseWeight: number): string | null =>
  houseWeight >= 0.1
    ? 'Striped bars are our starting guess for the crowd. They fade as more people play.'
    : null;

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
