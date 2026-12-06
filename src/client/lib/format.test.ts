import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InitResponse, PlayResult, UserSummary } from '../../shared/api.ts';
import { closesAtMs, dayStartMs } from '../../shared/day.ts';
import {
  absoluteUrl,
  chartHeader,
  chartHeights,
  formulaLine,
  lamps,
  logbookRow,
  nextBroadcastIn,
  plural,
  postUrl,
  splashView,
  statusLabel,
  statusNotes,
  streakLine,
  subredditUrl,
  percentileLine,
  yesterdayLine,
} from './format.ts';
import { decodeHandoff, encodeHandoff, isInitResponse } from './handoff.ts';

const DAY = 3;
const NOON = dayStartMs(DAY) + 12 * 3_600_000;

const play = (over: Partial<PlayResult> = {}): PlayResult => ({
  type: 'play',
  day: DAY,
  mode: 'onair',
  take: 134,
  call: 130,
  t: 142,
  points: 76,
  band: 'SOME STATIC',
  bars: 4,
  status: 'live',
  submitPoints: 76,
  finalPoints: null,
  offMhz: 1.2,
  formula: '100 − 20 × 1.2 = 76',
  n: 30,
  houseWeight: 0.25,
  hist: [],
  pins: null,
  percentile: 0.64,
  streak: 4,
  alreadyPlayed: false,
  counted: true,
  shared: false,
  closesAt: closesAtMs(DAY),
  ...over,
});

const user = (over: Partial<UserSummary> = {}): UserSummary => ({
  name: 'abc',
  streak: 4,
  maxStreak: 9,
  streakLost: false,
  played: 9,
  avg: 71,
  best: 92,
  hits80: 3,
  onboarded: true,
  subscribed: false,
  ...over,
});

const init = (over: Partial<InitResponse> = {}): InitResponse => ({
  type: 'init',
  postId: 't3_abc',
  username: 'abc',
  subredditName: 'HivemindFM',
  currentDay: DAY,
  day: DAY,
  mode: 'onair',
  status: 'live',
  broadcast: {
    id: 'b003',
    subject: 'Pineapple on pizza',
    question: 'Crime or delicacy?',
    poleA: 'Crime',
    poleB: 'Delicacy',
    rerunOfDay: null,
  },
  listeners: 214,
  closesAt: closesAtMs(DAY),
  user: user(),
  play: null,
  yesterday: {
    day: 2,
    subject: 'Reclining seat',
    poleA: 'Totally fine',
    poleB: 'Rude',
    tFinal: 114,
    n: 186,
    yourFinal: 81,
    permalink: '/r/x/comments/2',
  },
  ...over,
});

describe('formulaLine (§3.3 worked examples, T = 102.2 FM, plain M2-C wording)', () => {
  test('call 101.0 → 76', () => {
    assert.equal(formulaLine(130, 142), 'Score = 100 − 20 × 1.2 MHz off = 76');
  });
  test('call 102.2 → 100', () => {
    assert.equal(formulaLine(142, 142), 'Score = 100 − 20 × 0.0 MHz off = 100');
  });
  test('call 98.0 → 16', () => {
    assert.equal(formulaLine(100, 142), 'Score = 100 − 20 × 4.2 MHz off = 16');
  });
  test('call 95.0 → 0 (raw below zero)', () => {
    assert.equal(formulaLine(70, 142), 'Score = 100 − 20 × 7.2 MHz off, below zero, so 0');
  });
  test('exactly 5.0 MHz off', () => {
    assert.equal(formulaLine(192, 142), 'Score = 100 − 20 × 5.0 MHz off = 0');
  });
});

describe('status label and notes (§3.4)', () => {
  test('labels', () => {
    assert.equal(statusLabel(play()), 'LIVE');
    assert.equal(statusLabel(play({ status: 'final' })), 'FINAL');
    assert.equal(statusLabel(play({ mode: 'replay', status: 'final' })), 'REPLAY');
  });

  test('live note shows the countdown to 00:00 UTC', () => {
    const notes = statusNotes(play(), NOON);
    assert.equal(notes[0], 'LIVE · final result at 00:00 UTC (in 12h 0m)');
    assert.equal(notes[1], 'Your score moves with the crowd until then.');
  });

  test('live note mentions a moved crowd', () => {
    const notes = statusNotes(play({ points: 72, submitPoints: 76 }), NOON);
    assert.match(notes[1] ?? '', /You had 76 when you played; the crowd has moved since/);
  });

  test('final note shows the locked crowd and the old live score', () => {
    const notes = statusNotes(play({ status: 'final', t: 150, points: 60, submitPoints: 76 }), NOON);
    assert.deepEqual(notes, [
      'FINAL · the crowd landed at 103.0',
      'You had 76 when you played.',
    ]);
  });

  test('replay note', () => {
    const notes = statusNotes(play({ mode: 'replay', status: 'final' }), NOON);
    assert.equal(notes[0], 'PRACTICE · not scored');
  });
});

describe('percentileLine (§3.5)', () => {
  test('pole B lean uses pct', () => {
    assert.equal(
      percentileLine(play(), 'Crime', 'Delicacy'),
      'You lean Delicacy harder than 64% of players.'
    );
  });
  test('pole A lean uses 1 − pct', () => {
    assert.equal(
      percentileLine(play({ take: 40, percentile: 0.1 }), 'Crime', 'Delicacy'),
      'You lean Crime harder than 90% of players.'
    );
  });
  test('right in the middle → no line', () => {
    assert.equal(percentileLine(play({ take: 102 }), 'A', 'B'), null);
  });
  test('hidden below 5 players (the tiny-crowd chip speaks instead)', () => {
    assert.equal(percentileLine(play({ n: 3, percentile: null }), 'A', 'B'), null);
  });
});

describe('chart header and helpers (§6.4)', () => {
  test('tiny crowd says "so far"', () => {
    assert.equal(chartHeader({ n: 3 }), "EVERYONE'S OPINIONS · 3 players so far · CROWD = the middle");
  });
  test('big crowd', () => {
    assert.equal(chartHeader({ n: 214 }), "EVERYONE'S OPINIONS · 214 players · CROWD = the middle");
  });
  test('singular player', () => {
    assert.equal(plural(1, 'player'), '1 player');
    assert.equal(chartHeader({ n: 1 }), "EVERYONE'S OPINIONS · 1 player so far · CROWD = the middle");
  });
  test('chartHeights scales the tallest stack to maxPx', () => {
    const h = chartHeights(
      [
        { real: 2, house: 2 },
        { real: 0, house: 1 },
      ],
      80
    );
    assert.deepEqual(h, [
      { real: 40, house: 40 },
      { real: 0, house: 20 },
    ]);
  });
  test('chartHeights of an empty chart', () => {
    assert.deepEqual(chartHeights([{ real: 0, house: 0 }], 80), [{ real: 0, house: 0 }]);
  });
  test('lamps', () => {
    assert.deepEqual(lamps(3, 5), [true, true, true, false, false]);
    assert.equal(lamps(12).filter(Boolean).length, 7);
    assert.equal(lamps(0).filter(Boolean).length, 0);
  });
});

describe('splash lines (§6.1)', () => {
  test('yesterday final', () => {
    assert.equal(
      yesterdayLine(init().yesterday),
      'Yesterday: Reclining seat → the crowd landed at 99.4 (leans Rude) · you scored 81'
    );
  });
  test('yesterday not closed yet', () => {
    const y = init().yesterday;
    assert.ok(y);
    assert.equal(
      yesterdayLine({ ...y, tFinal: null, yourFinal: null }),
      'Yesterday: Reclining seat · 186 players · result coming soon'
    );
  });
  test('no yesterday', () => {
    assert.equal(yesterdayLine(null), null);
  });
  test('streak line', () => {
    assert.equal(streakLine(user()), 'Streak 4 · Best 92');
    assert.equal(streakLine(user({ played: 0 })), null);
    assert.equal(streakLine(null), null);
    assert.equal(
      streakLine(user({ streak: 0, streakLost: true })),
      'Streak lost. Play today to start a new one'
    );
  });
  test('next broadcast countdown', () => {
    assert.equal(nextBroadcastIn(DAY, NOON), '12h 0m');
    assert.equal(nextBroadcastIn(DAY, closesAtMs(DAY) + 1), 'any moment now');
  });
});

describe('splashView states (§6.1)', () => {
  test('fresh', () => {
    const v = splashView(init(), NOON);
    assert.equal(v.header, 'BROADCAST #3 · WED DEC 9');
    assert.equal(v.meta, '214 players so far · closes in 12h 0m');
    assert.deepEqual(v.button, { label: 'PLAY', action: 'expand' });
    assert.equal(v.lampOn, true);
    assert.equal(v.played, null);
    assert.equal(v.markers, null);
  });
  test('already played', () => {
    const v = splashView(init({ play: play() }), NOON);
    assert.equal(v.button.label, 'SEE MY RESULT');
    assert.equal(v.played, 'You scored 76 so far · crowd now at 102.2');
    assert.deepEqual(v.markers, { take: 134, call: 130, t: 142 });
  });
  test('logged out', () => {
    const v = splashView(init({ mode: 'loggedOut', user: null }), NOON);
    assert.deepEqual(v.button, { label: 'LOG IN TO PLAY', action: 'login' });
    assert.ok(v.yesterday);
    assert.equal(v.streak, null);
  });
  test('closed (old post)', () => {
    const v = splashView(init({ mode: 'replay', status: 'closed' }), NOON);
    assert.equal(v.lampOn, false);
    assert.equal(v.meta, 'OFF AIR · 214 players');
    assert.equal(v.button.label, 'PRACTICE (NOT SCORED)');
  });
  test('closed and played shows the final crowd', () => {
    const v = splashView(
      init({ mode: 'replay', status: 'closed', play: play({ status: 'final', t: 150, points: 60 }) }),
      NOON
    );
    assert.equal(v.meta, 'OFF AIR · crowd landed at 103.0 · 214 players');
    assert.equal(v.played, 'You scored 60 · crowd landed at 103.0');
  });
  test('not a broadcast', () => {
    const v = splashView(init({ mode: 'notBroadcast', day: null, broadcast: null }), NOON);
    assert.equal(v.subject, 'Not a broadcast post');
  });
});

describe('logbookRow (§6.7)', () => {
  test('closed day with a final score', () => {
    const r = logbookRow({
      day: 2,
      subject: 'Reclining seat',
      poleA: 'Totally fine',
      poleB: 'Rude',
      status: 'closed',
      tFinal: 114,
      n: 186,
      yourFinal: 81,
      yourLive: 85,
      yourTake: 134,
      yourCall: 110,
      yourReplay: false,
      permalink: null,
    });
    assert.deepEqual(r, {
      title: '#2 Reclining seat',
      crowd: 'crowd 99.4 (leans Rude)',
      you: 'you scored 81',
      listeners: '186 players',
      takeCall: { take: 'you 101.4', call: 'your guess 99.0' },
    });
  });
  test('live day', () => {
    const r = logbookRow({
      day: 3,
      subject: 'S',
      poleA: 'A',
      poleB: 'B',
      status: 'live',
      tFinal: null,
      n: 1,
      yourFinal: null,
      yourLive: 76,
      yourTake: null,
      yourCall: null,
      yourReplay: false,
      permalink: null,
    });
    assert.equal(r.crowd, 'crowd still deciding');
    assert.equal(r.you, 'you scored 76 so far');
    assert.equal(r.listeners, '1 player');
    assert.equal(r.takeCall, null);
  });
  test('replay play shows take/call with a replay tag', () => {
    const r = logbookRow({
      day: 1,
      subject: 'S',
      poleA: 'A',
      poleB: 'B',
      status: 'closed',
      tFinal: 100,
      n: 4,
      yourFinal: null,
      yourLive: null,
      yourTake: 0,
      yourCall: 200,
      yourReplay: true,
      permalink: null,
    });
    assert.equal(r.you, 'practice (not scored)');
    assert.deepEqual(r.takeCall, { take: 'you 88.0', call: 'your guess 108.0' });
  });
});

describe('urls', () => {
  test('absoluteUrl', () => {
    assert.equal(absoluteUrl('/r/x/comments/1/'), 'https://www.reddit.com/r/x/comments/1/');
    assert.equal(absoluteUrl('r/x'), 'https://www.reddit.com/r/x');
    assert.equal(absoluteUrl('https://reddit.com/a'), 'https://reddit.com/a');
  });
  test('postUrl', () => {
    assert.equal(postUrl('t3_1abc'), 'https://www.reddit.com/comments/1abc');
  });
  test('subredditUrl uses the current subreddit name', () => {
    assert.equal(subredditUrl('hivemind_fm_dev'), 'https://www.reddit.com/r/hivemind_fm_dev');
  });
});

describe('sessionStorage handoff', () => {
  const data = init();
  test('round trip', () => {
    const raw = encodeHandoff(data, 1000);
    assert.deepEqual(decodeHandoff(raw, 't3_abc', 2000), data);
  });
  test('stale handoff is ignored', () => {
    const raw = encodeHandoff(data, 1000);
    assert.equal(decodeHandoff(raw, 't3_abc', 1000 + 61_000), null);
  });
  test('other post is ignored', () => {
    assert.equal(decodeHandoff(encodeHandoff(data, 1000), 't3_other', 1000), null);
  });
  test('unknown post id accepts any', () => {
    assert.deepEqual(decodeHandoff(encodeHandoff(data, 1000), undefined, 1000), data);
  });
  test('junk is ignored', () => {
    assert.equal(decodeHandoff(null, undefined, 0), null);
    assert.equal(decodeHandoff('not json', undefined, 0), null);
    assert.equal(decodeHandoff('{"at":1,"data":{"type":"play"}}', undefined, 1), null);
    assert.equal(isInitResponse({ type: 'init' }), false);
    assert.equal(isInitResponse(data), true);
  });
});
