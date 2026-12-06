/**
 * Broadcast day arithmetic (design §3.6). Pure functions, no clock access:
 * callers pass `nowMs` so the server can apply a time-travel offset.
 */

export const DAY_MS = 86_400_000;

/** 00:00 UTC on Mon 2026-12-07 = start of Broadcast #1. */
export const EPOCH_MS = Date.UTC(2026, 11, 7);

/** Broadcast number for an instant: `floor((now − epoch) / day) + 1`. */
export const dayNumber = (nowMs: number): number =>
  Math.floor((nowMs - EPOCH_MS) / DAY_MS) + 1;

/** 00:00 UTC on broadcast day N (the moment it opens). */
export const dayStartMs = (day: number): number =>
  EPOCH_MS + (day - 1) * DAY_MS;

/** 00:00 UTC on day N+1 (the moment broadcast N closes). */
export const closesAtMs = (day: number): number => dayStartMs(day + 1);

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const MONTHS = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
] as const;

/** `WED DEC 9` for day 3 (UTC calendar date of the broadcast). */
export const dayLabel = (day: number): string => {
  const d = new Date(dayStartMs(day));
  return `${WEEKDAYS[d.getUTCDay()] ?? ''} ${MONTHS[d.getUTCMonth()] ?? ''} ${d.getUTCDate()}`;
};

/**
 * Broadcast number shown to players (V3-A P1-13). The internal day index
 * (`dayNumber`, used for Redis keys and the bundled schedule) is anchored to
 * EPOCH_MS and can be 0 or negative for an install made before it. Players see
 * the number counted from this installation's first broadcast day instead:
 * `#1` = the first broadcast of the install. Never below 1.
 */
export const broadcastNo = (day: number, firstDay: number | null): number =>
  Math.max(1, day - (firstDay ?? day) + 1);

/**
 * Inverse of broadcastNo for the mod queue form: broadcast number → internal
 * day. Without a recorded first day, #1 is `currentDay`.
 */
export const dayFromNo = (no: number, firstDay: number | null, currentDay: number): number =>
  (firstDay ?? currentDay) + no - 1;

/** `BROADCAST #3 · WED DEC 9` (`no` = broadcastNo, `day` = internal day for the date). */
export const broadcastHeader = (no: number, day: number): string =>
  `BROADCAST #${no} · ${dayLabel(day)}`;

/**
 * Countdown text for a remaining duration: `6h 12m`, `12m`, `<1m`.
 * Minutes are floored; returns `closed` when the time has passed.
 */
export const formatCountdown = (remainingMs: number): string => {
  if (remainingMs <= 0) return 'closed';
  const totalMin = Math.floor(remainingMs / 60_000);
  if (totalMin < 1) return '<1m';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

/** `closes in 6h 12m` text for broadcast N at time `nowMs`. */
export const closesIn = (day: number, nowMs: number): string =>
  formatCountdown(closesAtMs(day) - nowMs);

export type PlayMode = 'onair' | 'replay';

/**
 * On-air if the post's day is today and it hasn't been closed early;
 * otherwise a replay (scored against T_final, not counted).
 */
export const playMode = (
  postDay: number,
  currentDay: number,
  closed: boolean
): PlayMode => (postDay === currentDay && !closed ? 'onair' : 'replay');

export type StreakState = {
  streak: number;
  maxStreak: number;
  /**
   * Last day with an on-air play; null = never played. (Internal day indexes
   * can be 0 or negative before EPOCH_MS, so 0 is a real day, not a sentinel.)
   */
  lastDay: number | null;
};

export const EMPTY_STREAK: StreakState = { streak: 0, maxStreak: 0, lastDay: null };

/**
 * Streak update for an on-air play on day N (§3.6). The play counts at once:
 * the streak goes up on submit and settlement never changes it. A second
 * on-air play on the same day (defensive; submit allows one) keeps the streak, at least 1.
 */
export const applyOnAirPlay = (s: StreakState, day: number): StreakState => {
  let streak: number;
  if (s.lastDay === day) streak = Math.max(1, s.streak);
  else if (s.lastDay !== null && s.lastDay === day - 1) streak = s.streak + 1;
  else streak = 1;
  return { streak, maxStreak: Math.max(s.maxStreak, streak), lastDay: day };
};

/** Streak shown on screen: 0 once a day has been skipped. */
export const displayedStreak = (s: StreakState, currentDay: number): number =>
  s.lastDay !== null && s.lastDay >= currentDay - 1 ? s.streak : 0;

/** True if the player had a streak that is now broken (show "Streak lost"). */
export const streakLost = (s: StreakState, currentDay: number): boolean =>
  s.streak > 0 && displayedStreak(s, currentDay) === 0;
