import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_STREAK,
  type StreakState,
  applyOnAirPlay,
  broadcastHeader,
  broadcastNo,
  dayFromNo,
  closesAtMs,
  closesIn,
  dayLabel,
  dayNumber,
  dayStartMs,
  displayedStreak,
  formatCountdown,
  playMode,
  streakLost,
} from './day.ts';

const utc = (iso: string) => Date.parse(iso);

describe('§3.6 day number', () => {
  test('Broadcast #1 = Mon 2026-12-07, #3 = Wed Dec 9', () => {
    assert.equal(dayNumber(utc('2026-12-07T00:00:00Z')), 1);
    assert.equal(dayNumber(utc('2026-12-09T08:00:00Z')), 3);
    assert.equal(dayLabel(1), 'MON DEC 7');
    assert.equal(dayLabel(3), 'WED DEC 9');
    assert.equal(broadcastHeader(3, 3), 'BROADCAST #3 · WED DEC 9');
    assert.equal(broadcastHeader(1, 0), 'BROADCAST #1 · SUN DEC 6');
    assert.equal(dayLabel(21), 'SUN DEC 27');
  });

  test('UTC boundary: 23:59:59.999 is still day N, 00:00:00 is N+1', () => {
    assert.equal(dayNumber(utc('2026-12-13T23:59:59.999Z')), 7);
    assert.equal(dayNumber(utc('2026-12-14T00:00:00.000Z')), 8);
    assert.equal(dayNumber(utc('2026-12-07T23:59:59Z')), 1);
    assert.equal(dayNumber(utc('2026-12-08T00:00:00Z')), 2);
  });

  test('before the epoch the numbers keep going down (day 0 = Dec 6)', () => {
    assert.equal(dayNumber(utc('2026-12-06T12:00:00Z')), 0);
    assert.equal(dayNumber(utc('2026-12-05T12:00:00Z')), -1);
  });

  test('opens at 00:00 UTC on day N, closes at 00:00 UTC on day N+1', () => {
    assert.equal(dayStartMs(3), utc('2026-12-09T00:00:00Z'));
    assert.equal(closesAtMs(3), utc('2026-12-10T00:00:00Z'));
    assert.equal(dayNumber(dayStartMs(5)), 5);
    assert.equal(dayNumber(closesAtMs(5) - 1), 5);
  });
});

describe('§3.6 countdown', () => {
  test('`closes in 6h 12m`', () => {
    assert.equal(closesIn(3, utc('2026-12-09T17:48:00Z')), '6h 12m');
    assert.equal(closesIn(3, utc('2026-12-09T17:48:30Z')), '6h 11m');
  });

  test('short and expired durations', () => {
    assert.equal(formatCountdown(12 * 60_000 + 5_000), '12m');
    assert.equal(formatCountdown(59_000), '<1m');
    assert.equal(formatCountdown(0), 'closed');
    assert.equal(formatCountdown(-5), 'closed');
    assert.equal(formatCountdown(24 * 3_600_000), '24h 0m');
  });
});

describe('§3.6 on-air vs replay', () => {
  test('played #7 at 23:59 UTC → counts for #7 (on-air)', () => {
    const cur = dayNumber(utc('2026-12-13T23:59:00Z'));
    assert.equal(cur, 7);
    assert.equal(playMode(7, cur, false), 'onair');
  });

  test("played #7's post at 00:01 UTC on day #8 → REPLAY", () => {
    const cur = dayNumber(utc('2026-12-14T00:01:00Z'));
    assert.equal(cur, 8);
    assert.equal(playMode(7, cur, false), 'replay');
  });

  test('a day closed early by a mod is a replay', () => {
    assert.equal(playMode(7, 7, true), 'replay');
  });
});

describe('§3.6 streak', () => {
  const playDays = (days: number[], start: StreakState = EMPTY_STREAK) =>
    days.reduce((s, d) => applyOnAirPlay(s, d), start);

  test('played #3, #4, #5 → streak 3', () => {
    const s = playDays([3, 4, 5]);
    assert.deepEqual(s, { streak: 3, maxStreak: 3, lastDay: 5 });
  });

  test('skipped #6, played #7 → streak 1, best 3', () => {
    const s = playDays([3, 4, 5, 7]);
    assert.deepEqual(s, { streak: 1, maxStreak: 3, lastDay: 7 });
  });

  test('first ever play → streak 1 (also on day 1)', () => {
    assert.deepEqual(playDays([1]), { streak: 1, maxStreak: 1, lastDay: 1 });
    assert.deepEqual(playDays([9]), { streak: 1, maxStreak: 1, lastDay: 9 });
  });

  test('same day twice → unchanged', () => {
    const s = playDays([3, 4]);
    assert.deepEqual(applyOnAirPlay(s, 4), s);
  });

  test('displayed streak: kept through yesterday, 0 once a day is skipped', () => {
    const s = playDays([3, 4, 5]);
    assert.equal(displayedStreak(s, 5), 3);
    assert.equal(displayedStreak(s, 6), 3); // haven't played today yet
    assert.equal(displayedStreak(s, 7), 0); // skipped #6
    assert.equal(streakLost(s, 7), true);
    assert.equal(streakLost(s, 6), false);
    assert.equal(displayedStreak(EMPTY_STREAK, 3), 0);
    assert.equal(streakLost(EMPTY_STREAK, 3), false);
  });

  test('V3-A P1-12: a play on internal day 0 (or below) counts at once', () => {
    // Day 0 used to be the "never played" sentinel, so playing on day 0 showed "0 days · best 0".
    const s = applyOnAirPlay(EMPTY_STREAK, 0);
    assert.deepEqual(s, { streak: 1, maxStreak: 1, lastDay: 0 });
    assert.equal(displayedStreak(s, 0), 1);
    assert.equal(displayedStreak(s, 1), 1);
    assert.deepEqual(applyOnAirPlay(s, 1), { streak: 2, maxStreak: 2, lastDay: 1 });
    assert.deepEqual(playDays([-2, -1, 0]), { streak: 3, maxStreak: 3, lastDay: 0 });
  });

  test('a second on-air play on the same day (defensive) keeps the streak, never 0', () => {
    assert.deepEqual(applyOnAirPlay({ streak: 0, maxStreak: 0, lastDay: 0 }, 0), {
      streak: 1,
      maxStreak: 1,
      lastDay: 0,
    });
  });
});

describe('V3-A P1-13 broadcast numbering per install', () => {
  test('#1 = first broadcast day of the install, counting up', () => {
    assert.equal(broadcastNo(0, 0), 1);
    assert.equal(broadcastNo(1, 0), 2);
    assert.equal(broadcastNo(15, 15), 1);
    assert.equal(broadcastNo(17, 15), 3);
    assert.equal(broadcastNo(-3, -3), 1);
  });

  test('never #0 or negative', () => {
    assert.equal(broadcastNo(0, null), 1);
    assert.equal(broadcastNo(-5, null), 1);
    assert.equal(broadcastNo(3, 5), 1);
  });

  test('dayFromNo inverts broadcastNo (mod queue form)', () => {
    assert.equal(dayFromNo(1, 0, 4), 0);
    assert.equal(dayFromNo(3, 15, 16), 17);
    assert.equal(dayFromNo(2, null, 7), 8);
    for (const d of [0, 3, 9]) assert.equal(dayFromNo(broadcastNo(d, 0), 0, 0), d);
  });
});
