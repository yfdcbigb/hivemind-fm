/**
 * Share text for the reply under the pinned comment (design §6.5, §7.3 /api/share).
 */
import { formatFm, isEstimate, leanOf, offMhz, signalBars } from './scoring.ts';

export const WHY_MAX = 140;

const URL_RE =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|ly|co|me|tv|xyz|app|dev|info|biz|link)\b|\]\()/i;

export type SanitizedWhy = { ok: true; why: string } | { ok: false; error: string };

/**
 * trim, collapse newlines to spaces, strip leading `#`/`>` (markdown headings
 * and quotes), cap at 140 chars, reject anything that looks like a URL.
 */
export const sanitizeWhy = (input: unknown): SanitizedWhy => {
  if (input === undefined || input === null) return { ok: true, why: '' };
  if (typeof input !== 'string') return { ok: false, error: 'why must be text' };
  let why = input
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  why = why.replace(/^[#>\s]+/, '');
  if (URL_RE.test(why)) return { ok: false, error: 'Links are not allowed' };
  if (why.length > WHY_MAX) why = why.slice(0, WHY_MAX).trimEnd();
  return { ok: true, why };
};

export type ShareInput = {
  /** Broadcast number shown to players (#1 = first broadcast of this install). */
  no: number;
  subject: string;
  poleA: string;
  poleB: string;
  take: number;
  call: number;
  /** Crowd value (grid units). Only printed once the day is settled. */
  t: number;
  /** Real players (decides "crowd" vs "crowd estimate" after settlement). */
  n: number;
  points: number;
  /** LIVE, FINAL or REPLAY */
  statusLabel: string;
  streak: number;
  why: string;
};

/** LIVE / FINAL / REPLAY in plain words for the share text. */
export const statusPlain = (label: string): string =>
  label === 'FINAL' ? 'final' : label === 'REPLAY' ? 'practice, not scored' : 'so far';

/**
 * True once the crowd value is public: FINAL, or a REPLAY (replays only happen
 * after the day closed and are scored against T_final). Before that, nothing
 * shared may contain the crowd value, the guess, or the miss direction (V3-A P0-4).
 */
export const isSettled = (label: string): boolean => label === 'FINAL' || label === 'REPLAY';

/** Wordle-style score bar: one 🟩 per signal bar (ceil(points / 20)), ⬛ for the rest. */
export const scoreGlyphs = (pts: number): string => {
  const filled = signalBars(pts);
  return '🟩'.repeat(filled) + '⬛'.repeat(5 - filled);
};

/** Backslash-escapes Reddit markdown characters so free text renders literally. */
export const escapeMarkdown = (text: string): string => text.replace(/[\\`*_~^|[\]<>]/g, '\\$&');

/** Undoes escapeMarkdown for the in-app preview (Reddit shows the characters literally). */
export const unescapeMarkdown = (text: string): string => text.replace(/\\([\\`*_~^|[\]<>])/g, '$1');

/** `missed the crowd by 1.4 MHz` / `hit the crowd dead on` (absolute distance, no direction). */
export const missText = (call: number, t: number): string => {
  const d = offMhz(call, t);
  return d === 0 ? 'hit the crowd dead on' : `missed the crowd by ${d.toFixed(1)} MHz`;
};

/** `HIVEMIND FM #12 📻 🟩🟩🟩🟩⬛ 78 pts` (no spoilers in it). */
export const shareHeadline = (no: number, pts: number): string =>
  `HIVEMIND FM #${no} 📻 ${scoreGlyphs(pts)} ${pts} pts`;

const capFirst = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** `I lean Delicacy` / `I sit right in the middle` (your own opinion's side, no number). */
export const myLean = (take: number, poleA: string, poleB: string): string => {
  const lean = leanOf(take);
  return lean === 'centre' ? 'I sit right in the middle' : `I lean ${lean === 'A' ? poleA : poleB}`;
};

/** After settlement only: `>!Crowd 103.0 · my guess 101.0!<` (spoiler). */
const settledLine = (s: ShareInput): string =>
  `>!${isEstimate(s.n) ? 'Crowd estimate' : 'Crowd'} ${formatFm(s.t)} · my guess ${formatFm(s.call)}!<`;

/**
 * The user-voice reply (posted with runAs USER), Wordle-style. Reddit needs
 * blank lines between paragraphs. Before settlement it carries only the score
 * and the absolute miss distance; the crowd value and the guess are added
 * (as a spoiler) only once the day is FINAL.
 */
export const shareText = (s: ShareInput): string => {
  const lines = [
    shareHeadline(s.no, s.points),
    `${escapeMarkdown(s.subject)} · ${capFirst(missText(s.call, s.t))} (${statusPlain(s.statusLabel)})`,
  ];
  if (isSettled(s.statusLabel)) lines.push(settledLine(s));
  const me = escapeMarkdown(myLean(s.take, s.poleA, s.poleB));
  lines.push(s.streak > 0 ? `${me} · 🔥 ${s.streak}-day streak` : me);
  if (s.why) lines.push(`"${escapeMarkdown(s.why)}"`);
  lines.push('Can you read the room? Play in the post above.');
  return lines.join('\n\n');
};

/**
 * App-account fallback: structured text only, never user free text (§7.3 step 4).
 * Same no-leak rule as shareText.
 */
export const appShareText = (username: string, s: ShareInput): string =>
  `u/${username} played ${shareHeadline(s.no, s.points)} · ${missText(s.call, s.t)} (${statusPlain(s.statusLabel)})` +
  (s.streak > 0 ? ` · 🔥 ${s.streak}` : '') +
  (isSettled(s.statusLabel) ? `\n\n${settledLine(s)}` : '');
