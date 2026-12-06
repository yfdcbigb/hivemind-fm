/**
 * Display strings and view models for the client (design §6). Pure, DOM-free.
 */
import type {
  InitResponse,
  LogbookEntry,
  PlayResult,
  UserSummary,
  YesterdaySummary,
} from '../../shared/api.ts';
import { broadcastHeader, closesAtMs, formatCountdown } from '../../shared/day.ts';
import type { HistBin } from '../../shared/scoring.ts';
import {
  HOUSE_NOTE_MIN,
  crowdIsAt,
  crowdTag,
  estimateLine,
  housePct,
  leanPlain,
  realPlayers,
} from '../../shared/copy.ts';
import {
  CURVE_DIV,
  MISS_CUTOFF_MHZ,
  MISS_FLOOR,
  TOP_PCT_MIN_N,
  formatFm,
  formula,
  houseWeight,
  isEstimate,
  leanOf,
  offMhz,
} from '../../shared/scoring.ts';

/** `1 listener` / `3 listeners` */
export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The score formula filled in, shown small under the lead sentence (V3-A curve):
 * `Score = 100 × e^(−2.0²/8) = 61 (2.0 MHz off)`, the 8-point floor for a
 * reasonable miss, or 0 beyond 6 MHz.
 */
export const formulaLine = (call: number, t: number): string => {
  const f = formula(call, t);
  const expr = `Score = 100 × e^(−${f.offText}²/${CURVE_DIV})`;
  if (f.kind === 'cutoff') return `${f.offText} MHz off: more than ${MISS_CUTOFF_MHZ} MHz, so 0`;
  if (f.kind === 'floor') return `${expr} < ${MISS_FLOOR}, so the ${MISS_FLOOR}-point floor (${f.offText} MHz off)`;
  return `${expr} = ${f.points} (${f.offText} MHz off)`;
};

export type StatusLabel = 'LIVE' | 'FINAL' | 'REPLAY';

export const statusLabel = (play: Pick<PlayResult, 'mode' | 'status'>): StatusLabel =>
  play.mode === 'replay' ? 'REPLAY' : play.status === 'final' ? 'FINAL' : 'LIVE';

/** Live vs final note under the score strip (§3.4, §6.4). */
export const statusNotes = (
  play: Pick<PlayResult, 'mode' | 'status' | 't' | 'n' | 'points' | 'submitPoints' | 'closesAt'>,
  nowMs: number
): string[] => {
  if (play.mode === 'replay') {
    return [
      'PRACTICE · not scored',
      isEstimate(play.n)
        ? `Compared with the final crowd estimate, ${formatFm(play.t)} (${realPlayers(play.n)}).`
        : `Compared with the crowd's final answer, ${formatFm(play.t)}.`,
    ];
  }
  if (play.status === 'final') {
    const lines = [`FINAL · ${crowdIsAt(play.t, play.n, false)}`];
    if (play.submitPoints !== play.points) {
      lines.push(`You had ${play.submitPoints} when you played.`);
    }
    return lines;
  }
  const lines = [`LIVE · final result at 00:00 UTC (in ${formatCountdown(play.closesAt - nowMs)})`];
  // V3-B: "your score moves with the crowd" is now said by the range line.
  if (play.submitPoints !== play.points) {
    lines.push(`You had ${play.submitPoints} when you played; the crowd has moved since.`);
  }
  return lines;
};

export type TopLine = {
  /** `Off by 4.1 MHz` / `Exactly right` */
  lead: string;
  points: number;
  /** `pts so far` / `pts (final)` / `pts (practice)` */
  suffix: string;
  /** Live score: drawn in a dashed box (V3-B #2). */
  provisional: boolean;
  /** `Off by 4.1 MHz · 18 pts so far` */
  text: string;
};

/**
 * V3-B #7: the ONE top line of the reveal (the dial pills carry the guess and
 * crowd values, so the line only says how far off and the score).
 */
export const revealTopLine = (
  play: Pick<PlayResult, 'call' | 't' | 'points' | 'mode' | 'status'>
): TopLine => {
  const d = offMhz(play.call, play.t);
  const lead = d === 0 ? 'Exactly right' : `Off by ${d.toFixed(1)} MHz`;
  const label = statusLabel(play);
  const suffix = label === 'LIVE' ? 'pts so far' : label === 'FINAL' ? 'pts (final)' : 'pts (practice)';
  return { lead, points: play.points, suffix, provisional: label === 'LIVE', text: `${lead} · ${play.points} ${suffix}` };
};

/**
 * V3-B #2: the honest range under a provisional score:
 * `18 now · likely 10–40 as more players join` (from `PlayResult.range`,
 * scoring.liveScoreRange). Null for final / practice scores.
 */
export const rangeLine = (
  play: Pick<PlayResult, 'points' | 'range' | 'mode' | 'status'>
): string | null => {
  if (statusLabel(play) !== 'LIVE' || !play.range) return null;
  const { lo, hi } = play.range;
  if (lo === hi) return `${play.points} now · unlikely to move much before the close`;
  return `${play.points} now · likely ${lo}–${hi} as more players join`;
};

/** Whole percent kept inside 1..99: the extremes get their own sentences. */
const midPct = (share: number): number => Math.min(99, Math.max(1, Math.round(share * 100)));

/**
 * V3-B #6 contrarian line (C1: exact counts, never "100% of" / "0% of"), no
 * score. Real players only (never the house prior); hidden below 5 real
 * players (`side` null) and when you are right in the middle. "so far" only
 * while the day is live.
 * - nobody else on your side: `You're the only one calling it "Crime" so far.`
 * - most extreme: `You call it "Crime" more strongly than everyone else so far.`
 *   (tied at the top: `Nobody calls it "Crime" more strongly than you so far.`)
 * - least extreme: `Everyone else so far calls it "Crime" even more strongly than you.`
 * - one other player: `… than the other player …` / `The other player …`
 * - under 20 real players, counts: `You call it "Crime" more strongly than 5 of
 *   the 7 other players so far.` / `2 of the 7 other players so far call it …`
 * - 20+: percent in 1..99: `… than 87% of players.` / `64% of players call it …`
 */
export const contrarianLine = (
  play: Pick<PlayResult, 'take' | 'side' | 'n' | 'mode' | 'status'>,
  poleA: string,
  poleB: string
): string | null => {
  const s = play.side;
  const lean = leanOf(play.take);
  if (!s || lean === 'centre' || s.others <= 0) return null;
  const pole = `"${lean === 'A' ? poleA : poleB}"`;
  const soFar = play.status === 'live' && play.mode === 'onair' ? ' so far' : '';
  const milder = Math.max(0, s.others - s.stronger - s.tied);

  if (s.sameSide === 0) return `You're the only one calling it ${pole}${soFar}.`;
  if (s.others === 1) {
    if (s.stronger === 1) return `The other player${soFar} calls it ${pole} even more strongly than you.`;
    if (s.tied === 1) return `You and the other player${soFar} call it ${pole} equally strongly.`;
    return `You call it ${pole} more strongly than the other player${soFar}.`;
  }
  if (s.stronger === 0) {
    return s.tied === 0
      ? `You call it ${pole} more strongly than everyone else${soFar}.`
      : `Nobody calls it ${pole} more strongly than you${soFar}.`;
  }
  if (milder === 0 && s.tied === 0) return `Everyone else${soFar} calls it ${pole} even more strongly than you.`;

  // Ties count half, as in the §3.5 percentile.
  const further = (milder + 0.5 * s.tied) / s.others;
  if (isEstimate(play.n)) {
    const ofOthers = `of the ${s.others} other players${soFar}`;
    if (further >= 0.5) return `You call it ${pole} more strongly than ${milder} ${ofOthers}.`;
    return `${s.stronger} ${ofOthers} ${s.stronger === 1 ? 'calls' : 'call'} it ${pole} even more strongly than you.`;
  }
  if (further >= 0.5) return `You call it ${pole} more strongly than ${midPct(further)}% of players.`;
  return `${midPct(1 - further)}% of players call it ${pole} even more strongly than you.`;
};

/** V3-B #9 / C1: label next to the small red-outline swatch on the chart's second line. */
export const GUESS_LEGEND = 'guesses';

/**
 * C1 compact legend, line 1 above the histogram (§6.4):
 * `EVERYONE'S OPINIONS · EST. = middle` while the crowd is an estimate
 * (n < 20 real players), else `EVERYONE'S OPINIONS · CROWD = middle`.
 */
export const chartHeader = (play: Pick<PlayResult, 'n'>): string =>
  `EVERYONE'S OPINIONS · ${crowdTag(play.n)} = middle`;

/**
 * C1 compact legend, line 2 (small): the honest numbers, always visible.
 * `18 real players + house estimate 36%` under 20 real players, else `214 players`.
 */
export const chartSubline = (n: number): string => estimateLine(n) ?? plural(n, 'player');

/**
 * C1: the chart explainer behind the `?` next to the header (what the bars,
 * the stripes and the red outline mean), one sentence per line.
 */
export const chartHelp = (n: number, guesses: boolean): string[] => {
  const lines = [
    `Bars = everyone's opinions. ${crowdTag(n)} = the middle of all the bars; your guess is scored against it.`,
  ];
  if (houseWeight(n) >= HOUSE_NOTE_MIN) {
    lines.push(
      `Striped bars = our starting guess (house estimate, ${housePct(n)}% of the weight now). They fade as real players join.`
    );
  }
  if (guesses) lines.push('Red outline = where players guessed the middle would be.');
  return lines;
};

export type BarHeights = { real: number; house: number; guess: number };

/**
 * Scales the 20 bins so the tallest mark is `maxPx` tall: an opinion stack
 * (real + house) or, when given, a guesses bin (V3-B #9, same vote units).
 */
export const chartHeights = (
  bins: readonly HistBin[],
  maxPx: number,
  guesses: readonly number[] | null = null
): BarHeights[] => {
  let max = 0;
  bins.forEach((b, i) => {
    max = Math.max(max, b.real + b.house, guesses?.[i] ?? 0);
  });
  if (max <= 0) return bins.map(() => ({ real: 0, house: 0, guess: 0 }));
  return bins.map((b, i) => ({
    real: (b.real / max) * maxPx,
    house: (b.house / max) * maxPx,
    guess: ((guesses?.[i] ?? 0) / max) * maxPx,
  }));
};

/**
 * `Yesterday: Reclining seat → the crowd landed at 99.4 (leans Rude) · you scored 81` (§6.1).
 * `withYou = false` drops your score (the recap card already says it, V3-B #8).
 */
export const yesterdayLine = (y: YesterdaySummary | null, withYou = true): string | null => {
  if (!y) return null;
  const head = `Yesterday: ${y.subject}`;
  if (y.tFinal === null) return `${head} · ${plural(y.n, 'player')} · result coming soon`;
  const you = withYou && y.yourFinal !== null ? ` · you scored ${y.yourFinal}` : '';
  const crowd = isEstimate(y.n) ? 'crowd estimate' : 'the crowd landed at';
  return `${head} · ${crowd} ${formatFm(y.tFinal)} (${leanPlain(y.tFinal, y.poleA, y.poleB)})${you}`;
};

/**
 * V3-B #8 next-day recap: `Yesterday you scored 81 (final), top 12%`. Only
 * with a final on-air score and its standing. `top Y%` needs 5+ ranked
 * players and a top-half finish; otherwise it says `#3 of 4`.
 */
export const recapLine = (y: YesterdaySummary | null): string | null => {
  if (!y || y.yourFinal === null || !y.yourRank) return null;
  const r = y.yourRank;
  const standing = r.of < TOP_PCT_MIN_N || r.topPct > 50 ? `#${r.rank} of ${r.of}` : `top ${r.topPct}%`;
  return `Yesterday you scored ${y.yourFinal} (final), ${standing}`;
};

/** Streak line for the splash; null if the player has never played. */
export const streakLine = (user: UserSummary | null): string | null => {
  if (!user || user.played === 0) return null;
  if (user.streakLost) return 'Streak lost. Play today to start a new one';
  const best = user.best === null ? '' : ` · Best ${user.best}`;
  return `Streak ${user.streak}${best}`;
};

/** 7 ON AIR lamps; the first `streak` (max 7) are lit. */
export const lamps = (streak: number, count = 7): boolean[] =>
  Array.from({ length: count }, (_, i) => i < Math.min(count, Math.max(0, streak)));

/** Countdown to the next broadcast (00:00 UTC after `currentDay`). */
export const nextBroadcastIn = (currentDay: number, nowMs: number): string => {
  const left = closesAtMs(currentDay) - nowMs;
  return left <= 0 ? 'any moment now' : formatCountdown(left);
};

/** Relative Reddit permalinks → absolute URLs for navigateTo. */
export const absoluteUrl = (permalink: string): string =>
  /^https?:\/\//.test(permalink)
    ? permalink
    : `https://www.reddit.com${permalink.startsWith('/') ? '' : '/'}${permalink}`;

/** `https://www.reddit.com/comments/1abc` for a `t3_1abc` post id. */
export const postUrl = (postId: string): string =>
  `https://www.reddit.com/comments/${postId.replace(/^t3_/, '')}`;

// ---------- splash view model (§6.1) ----------

export type SplashButton = { label: string; action: 'expand' | 'login' };

export type SplashMarkers = { take: number; call: number; t: number };

export type SplashView = {
  lampOn: boolean;
  header: string;
  subject: string;
  poleA: string;
  poleB: string;
  meta: string;
  button: SplashButton;
  played: string | null;
  streak: string | null;
  /** V3-B #8: "Yesterday you scored X (final), top Y%", shown first. */
  recap: string | null;
  yesterday: string | null;
  markers: SplashMarkers | null;
};

export const splashView = (init: InitResponse, nowMs: number): SplashView => {
  const recap = init.mode === 'loggedOut' ? null : recapLine(init.yesterday);
  const yesterday = yesterdayLine(init.yesterday, recap === null);
  if (init.mode === 'notBroadcast' || init.day === null || init.no === null || !init.broadcast) {
    return {
      lampOn: false,
      header: 'HIVEMIND FM',
      subject: 'Not a broadcast post',
      poleA: 'A',
      poleB: 'B',
      meta: 'Open the newest HIVEMIND FM post to play.',
      button: { label: 'OPEN', action: 'expand' },
      played: null,
      streak: null,
      recap,
      yesterday,
      markers: null,
    };
  }
  const play = init.play;
  const closed = init.status === 'closed' || init.mode === 'replay';
  const players = plural(init.listeners, 'player');
  let meta: string;
  if (closed) {
    const final =
      play && play.status === 'final'
        ? `${isEstimate(play.n) ? 'crowd estimate' : 'crowd landed at'} ${formatFm(play.t)} · `
        : '';
    meta = `OFF AIR · ${final}${isEstimate(init.listeners) ? realPlayers(init.listeners) : players}`;
  } else {
    const left = init.closesAt === null ? '' : ` · closes in ${formatCountdown(init.closesAt - nowMs)}`;
    meta = `${players} so far${left}`;
  }

  let button: SplashButton;
  if (init.mode === 'loggedOut') button = { label: 'LOG IN TO PLAY', action: 'login' };
  else if (play) button = { label: 'SEE MY RESULT', action: 'expand' };
  else if (closed) button = { label: 'PRACTICE (NOT SCORED)', action: 'expand' };
  else button = { label: 'PLAY', action: 'expand' };

  // Per-user (only the player who played sees it); "EST." while n < 20 real players.
  const crowdNow = play
    ? isEstimate(play.n)
      ? `${play.status === 'final' ? 'crowd estimate' : 'expected crowd'} ${formatFm(play.t)} (est.)`
      : `crowd ${play.status === 'final' ? 'landed at' : 'now at'} ${formatFm(play.t)}`
    : '';
  const played = play
    ? `You scored ${play.points}${statusLabel(play) === 'LIVE' ? ' so far' : statusLabel(play) === 'REPLAY' ? ' (practice)' : ''} · ${crowdNow}`
    : null;

  return {
    lampOn: !closed,
    header: broadcastHeader(init.no, init.day),
    subject: init.broadcast.subject,
    poleA: init.broadcast.poleA,
    poleB: init.broadcast.poleB,
    meta,
    button,
    played,
    streak: streakLine(init.user),
    recap,
    yesterday,
    markers: play ? { take: play.take, call: play.call, t: play.t } : null,
  };
};

// ---------- logbook (§6.7) ----------

export type LogbookRowView = {
  title: string;
  crowd: string;
  you: string;
  listeners: string;
  /** `you 101.4` / `your guess 101.0`, or null if you didn't play that day. */
  takeCall: { take: string; call: string } | null;
};

export const logbookRow = (e: LogbookEntry): LogbookRowView => {
  const crowd =
    e.tFinal === null
      ? 'crowd still deciding'
      : `${isEstimate(e.n) ? 'crowd est.' : 'crowd'} ${formatFm(e.tFinal)} (${leanPlain(e.tFinal, e.poleA, e.poleB)})`;
  const you =
    e.yourFinal !== null
      ? `you scored ${e.yourFinal}`
      : e.yourLive !== null
        ? `you scored ${e.yourLive} so far`
        : e.yourReplay
          ? 'practice (not scored)'
          : 'not played';
  const takeCall =
    e.yourTake !== null && e.yourCall !== null
      ? { take: `you ${formatFm(e.yourTake)}`, call: `your guess ${formatFm(e.yourCall)}` }
      : null;
  return {
    title: `#${e.no} ${e.subject}`,
    crowd,
    you,
    listeners: e.tFinal !== null && isEstimate(e.n) ? realPlayers(e.n) : plural(e.n, 'player'),
    takeCall,
  };
};

/** `https://www.reddit.com/r/<name>` for the JOIN fallback (§6.5). */
export const subredditUrl = (name: string): string => `https://www.reddit.com/r/${name}`;
