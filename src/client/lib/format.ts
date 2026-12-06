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
  PERCENTILE_MIN_N,
  band,
  formatFm,
  formula,
  furtherThan,
  leanOf,
  leanText,
} from '../../shared/scoring.ts';

/** `1 listener` / `3 listeners` */
export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`;

/** `OFF BY 1.2 MHz → 100 − 20 × 1.2 = 76 · SOME STATIC` (§2 step 4, §6.4). */
export const formulaLine = (call: number, t: number): string => {
  const f = formula(call, t);
  return `OFF BY ${f.offText} MHz → ${f.text} · ${band(f.points)}`;
};

export type StatusLabel = 'LIVE' | 'FINAL' | 'REPLAY';

export const statusLabel = (play: Pick<PlayResult, 'mode' | 'status'>): StatusLabel =>
  play.mode === 'replay' ? 'REPLAY' : play.status === 'final' ? 'FINAL' : 'LIVE';

/** Live vs final note under the score strip (§3.4, §6.4). */
export const statusNotes = (
  play: Pick<PlayResult, 'mode' | 'status' | 't' | 'points' | 'submitPoints' | 'closesAt'>,
  nowMs: number
): string[] => {
  if (play.mode === 'replay') {
    return [
      'REPLAY — not counted',
      `Scored against the crowd's final signal, ${formatFm(play.t)} FM.`,
    ];
  }
  if (play.status === 'final') {
    const lines = [`FINAL · the crowd locked at ${formatFm(play.t)} FM`];
    if (play.submitPoints !== play.points) {
      lines.push(`You had ${play.submitPoints} LIVE when you tuned in.`);
    }
    return lines;
  }
  const lines = [`LIVE · locks at 00:00 UTC (in ${formatCountdown(play.closesAt - nowMs)})`];
  lines.push(
    play.submitPoints !== play.points
      ? `You had ${play.submitPoints} when you tuned in; the crowd has moved since.`
      : 'Your score follows the crowd until it locks.'
  );
  return lines;
};

/** `Your take leans DELICACY — further than 64% of listeners` (§3.5). */
export const takeLine = (
  play: Pick<PlayResult, 'take' | 'percentile' | 'n' | 'mode'>,
  poleA: string,
  poleB: string
): string => {
  if (play.percentile === null) {
    return play.mode === 'onair' && play.n < PERCENTILE_MIN_N
      ? `You're listener #${play.n}. Percentiles unlock at ${PERCENTILE_MIN_N}.`
      : `Percentiles unlock at ${PERCENTILE_MIN_N} listeners.`;
  }
  const further = furtherThan(play.percentile, play.take);
  if (further === null || leanOf(play.take) === 'centre') {
    return `Your take: ${formatFm(play.take)} FM, dead centre.`;
  }
  const lean = leanText(play.take, poleA.toUpperCase(), poleB.toUpperCase());
  return `Your take ${lean} — further than ${Math.round(further * 100)}% of listeners`;
};

/** `CROWD SIGNAL · 214 listeners + house estimate 4%` (§6.4). */
export const chartHeader = (play: Pick<PlayResult, 'n' | 'houseWeight'>): string => {
  const house = Math.round(play.houseWeight * 100);
  const prefix = play.n <= 4 ? 'SMALL CROWD' : 'CROWD SIGNAL';
  return `${prefix} · ${plural(play.n, 'listener')} + house estimate ${house}%`;
};

/** Shown when you are the only real listener so far. */
export const firstListenerNote = (play: Pick<PlayResult, 'n' | 'mode'>): string | null =>
  play.mode === 'onair' && play.n === 1
    ? "You're the first listener! For now the crowd = house estimate + you."
    : null;

export type BarHeights = { real: number; house: number };

/** Scales the 20 bins so the tallest stack (real + house) is `maxPx` tall. */
export const chartHeights = (bins: readonly HistBin[], maxPx: number): BarHeights[] => {
  let max = 0;
  for (const b of bins) max = Math.max(max, b.real + b.house);
  if (max <= 0) return bins.map(() => ({ real: 0, house: 0 }));
  return bins.map((b) => ({
    real: (b.real / max) * maxPx,
    house: (b.house / max) * maxPx,
  }));
};

/** `Yesterday #2 Reclining seat → 99.4 FM (leans RUDE) · you 81 final` (§6.1). */
export const yesterdayLine = (y: YesterdaySummary | null): string | null => {
  if (!y) return null;
  const head = `Yesterday #${y.day} ${y.subject}`;
  if (y.tFinal === null) return `${head} · ${plural(y.n, 'listener')} · still locking`;
  const lean = leanText(y.tFinal, y.poleA.toUpperCase(), y.poleB.toUpperCase());
  const you = y.yourFinal !== null ? ` · you ${y.yourFinal} final` : '';
  return `${head} → ${formatFm(y.tFinal)} FM (${lean})${you}`;
};

/** Streak line for the splash; null if the player has never played. */
export const streakLine = (user: UserSummary | null): string | null => {
  if (!user || user.played === 0) return null;
  if (user.streakLost) return 'Streak lost — tune in today to restart';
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
  yesterday: string | null;
  markers: SplashMarkers | null;
};

export const splashView = (init: InitResponse, nowMs: number): SplashView => {
  const yesterday = yesterdayLine(init.yesterday);
  if (init.mode === 'notBroadcast' || init.day === null || !init.broadcast) {
    return {
      lampOn: false,
      header: 'HIVEMIND FM',
      subject: 'Not a broadcast post',
      poleA: 'A',
      poleB: 'B',
      meta: 'Open the newest HIVEMIND FM post to tune in.',
      button: { label: 'OPEN', action: 'expand' },
      played: null,
      streak: null,
      yesterday,
      markers: null,
    };
  }
  const play = init.play;
  const closed = init.status === 'closed' || init.mode === 'replay';
  const listeners = plural(init.listeners, 'listener');
  let meta: string;
  if (closed) {
    const final = play && play.status === 'final' ? `final ${formatFm(play.t)} FM · ` : '';
    meta = `OFF AIR · ${final}${listeners}`;
  } else {
    const left = init.closesAt === null ? '' : ` · closes in ${formatCountdown(init.closesAt - nowMs)}`;
    meta = `${listeners}${left}`;
  }

  let button: SplashButton;
  if (init.mode === 'loggedOut') button = { label: 'LOG IN TO TUNE IN', action: 'login' };
  else if (play) button = { label: 'SEE THE SIGNAL', action: 'expand' };
  else if (closed) button = { label: 'REPLAY (not counted)', action: 'expand' };
  else button = { label: 'TUNE IN', action: 'expand' };

  const played = play
    ? `You: ${play.points} ${statusLabel(play)} · crowd ${play.status === 'final' ? 'final' : 'now'} ${formatFm(play.t)} FM`
    : null;

  return {
    lampOn: !closed,
    header: broadcastHeader(init.day),
    subject: init.broadcast.subject,
    poleA: init.broadcast.poleA,
    poleB: init.broadcast.poleB,
    meta,
    button,
    played,
    streak: streakLine(init.user),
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
  /** `your take 101.4` / `your call 101.0`, or null if you didn't play that day. */
  takeCall: { take: string; call: string } | null;
};

export const logbookRow = (e: LogbookEntry): LogbookRowView => {
  const crowd =
    e.tFinal === null
      ? 'crowd still tuning'
      : `crowd ${formatFm(e.tFinal)} FM (${leanText(e.tFinal, e.poleA.toUpperCase(), e.poleB.toUpperCase())})`;
  const you =
    e.yourFinal !== null
      ? `you ${e.yourFinal}`
      : e.yourLive !== null
        ? `you ${e.yourLive} LIVE`
        : e.yourReplay
          ? 'replayed (not counted)'
          : 'not played';
  const takeCall =
    e.yourTake !== null && e.yourCall !== null
      ? { take: `your take ${formatFm(e.yourTake)}`, call: `your call ${formatFm(e.yourCall)}` }
      : null;
  return {
    title: `#${e.day} ${e.subject}`,
    crowd,
    you,
    listeners: plural(e.n, 'listener'),
    takeCall,
  };
};

/** `https://www.reddit.com/r/<name>` for the JOIN fallback (§6.5). */
export const subredditUrl = (name: string): string => `https://www.reddit.com/r/${name}`;
