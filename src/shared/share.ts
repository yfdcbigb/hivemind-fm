/**
 * Share text for the reply under the pinned comment (design §6.5, §7.3 /api/share).
 */
import { barsText, formatFm, leanText } from './scoring.ts';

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
  day: number;
  subject: string;
  poleA: string;
  poleB: string;
  take: number;
  call: number;
  points: number;
  bars: number;
  /** LIVE, FINAL or REPLAY */
  statusLabel: string;
  streak: number;
  why: string;
};

/** The user-voice reply (posted with runAs USER). Reddit needs blank lines between paragraphs. */
export const shareText = (s: ShareInput): string => {
  const lines = [
    `📻 HIVEMIND FM #${s.day} · ${s.subject}`,
    `My take: ${formatFm(s.take)} FM (${leanText(s.take, s.poleA, s.poleB)})`,
    `Crowd call: >!${formatFm(s.call)} FM → ${s.points} pts (${s.statusLabel})!<`,
    s.streak > 0
      ? `${barsText(s.bars)} · 🔥 ${s.streak}-day streak`
      : barsText(s.bars),
  ];
  if (s.why) lines.push(`"${s.why}"`);
  return lines.join('\n\n');
};

/** App-account fallback: structured text only, never user free text (§7.3 step 4). */
export const appShareText = (username: string, s: ShareInput): string =>
  `u/${username} tuned in: take ${formatFm(s.take)} FM (${leanText(s.take, s.poleA, s.poleB)}) · >!${s.points} pts!<` +
  (s.streak > 0 ? ` · 🔥${s.streak}` : '');
