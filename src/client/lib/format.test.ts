import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InitResponse, PlayResult, UserSummary } from '../../shared/api.ts';
import { closesAtMs, dayStartMs } from '../../shared/day.ts';
import {
  absoluteUrl,
  chartHeader,
  chartHelp,
  chartSubline,
  chartHeights,
  formulaLine,
  lamps,
  logbookRow,
  nextBroadcastIn,
  plural,
  postUrl,
  rangeLine,
  revealTopLine,
  splashView,
  statusLabel,
  statusNotes,
  streakLine,
  subredditUrl,
  contrarianLine,
  GUESS_LEGEND,
  recapLine,
  yesterdayLine,
} from './format.ts';
import { decodeHandoff, encodeHandoff, isInitResponse } from './handoff.ts';

const DAY = 3;
const NOON = dayStartMs(DAY) + 12 * 3_600_000;

const play = (over: Partial<PlayResult> = {}): PlayResult => ({
  type: 'play',
  day: DAY,
  no: DAY,
  mode: 'onair',
  take: 134,
  call: 130,
  t: 142,
  points: 84,
  band: 'SOME STATIC',
  bars: 5,
  status: 'live',
  submitPoints: 84,
  finalPoints: null,
  range: { lo: 61, hi: 97, driftMhz: 0.6 },
  offMhz: 1.2,
  formula: '100 × e^(−1.2²/8) = 84',
  n: 30,
  houseWeight: 0.25,
  hist: [],
  guesses: null,
  pins: null,
  percentile: 0.64,
  side: { others: 29, stronger: 10, tied: 1, sameSide: 20 },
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
  no: DAY,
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
    no: 2,
    subject: 'Reclining seat',
    poleA: 'Totally fine',
    poleB: 'Rude',
    tFinal: 114,
    n: 186,
    yourFinal: 81,
    yourRank: { rank: 23, of: 186, topPct: 13 },
    permalink: '/r/x/comments/2',
  },
  ...over,
});

describe('formulaLine (§3.3 worked examples, T = 102.2 FM, V3-A curve)', () => {
  test('call 101.0 → 84', () => {
    assert.equal(formulaLine(130, 142), 'Score = 100 × e^(−1.2²/8) = 84 (1.2 MHz off)');
  });
  test('call 102.2 → 100', () => {
    assert.equal(formulaLine(142, 142), 'Score = 100 × e^(−0.0²/8) = 100 (0.0 MHz off)');
  });
  test('call 100.2 → 61', () => {
    assert.equal(formulaLine(122, 142), 'Score = 100 × e^(−2.0²/8) = 61 (2.0 MHz off)');
  });
  test('call 98.0 → 11', () => {
    assert.equal(formulaLine(100, 142), 'Score = 100 × e^(−4.2²/8) = 11 (4.2 MHz off)');
  });
  test('exactly 5.0 MHz off → the 8-point floor', () => {
    assert.equal(formulaLine(192, 142), 'Score = 100 × e^(−5.0²/8) < 8, so the 8-point floor (5.0 MHz off)');
  });
  test('exactly 6.0 MHz off still gets the floor', () => {
    assert.equal(formulaLine(82, 142), 'Score = 100 × e^(−6.0²/8) < 8, so the 8-point floor (6.0 MHz off)');
  });
  test('call 95.0 (7.2 MHz off) → 0', () => {
    assert.equal(formulaLine(70, 142), '7.2 MHz off: more than 6 MHz, so 0');
  });
});

describe('V3-B #7 top line and #2 provisional range', () => {
  test('one top line: how far off + the score, live = provisional', () => {
    const top = revealTopLine(play({ call: 59, t: 100, points: 12 }));
    assert.equal(top.text, 'Off by 4.1 MHz · 12 pts so far');
    assert.equal(top.provisional, true);
    // No guess / crowd values in it (the dial pills carry those).
    assert.ok(!top.text.includes('93.9') && !top.text.includes('98.0'));
  });
  test('final and practice scores are solid, labelled', () => {
    const fin = revealTopLine(play({ status: 'final', call: 130, t: 142, points: 84 }));
    assert.equal(fin.text, 'Off by 1.2 MHz · 84 pts (final)');
    assert.equal(fin.provisional, false);
    const rp = revealTopLine(play({ mode: 'replay', status: 'final', call: 142, t: 142, points: 100 }));
    assert.equal(rp.text, 'Exactly right · 100 pts (practice)');
    assert.equal(rp.provisional, false);
  });
  test('range line only while live, from PlayResult.range', () => {
    assert.equal(rangeLine(play()), '84 now · likely 61–97 as more players join');
    assert.equal(
      rangeLine(play({ points: 100, range: { lo: 100, hi: 100, driftMhz: 0.2 } })),
      '100 now · unlikely to move much before the close'
    );
    assert.equal(rangeLine(play({ status: 'final', range: null })), null);
    assert.equal(rangeLine(play({ mode: 'replay', status: 'final' })), null);
    assert.equal(rangeLine(play({ range: null })), null);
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
    // V3-B: the range line says the score still moves; no second note.
    assert.deepEqual(notes, ['LIVE · final result at 00:00 UTC (in 12h 0m)']);
  });

  test('live note mentions a moved crowd', () => {
    const notes = statusNotes(play({ points: 72, submitPoints: 76 }), NOON);
    assert.match(notes[1] ?? '', /You had 76 when you played; the crowd has moved since/);
  });

  test('final note shows the locked crowd and the old live score', () => {
    const notes = statusNotes(play({ status: 'final', t: 150, points: 61, submitPoints: 84 }), NOON);
    assert.deepEqual(notes, [
      'FINAL · the crowd landed at 103.0',
      'You had 84 when you played.',
    ]);
  });

  test('final note while the crowd is still mostly the house estimate', () => {
    const notes = statusNotes(play({ status: 'final', n: 3, points: 84, submitPoints: 84 }), NOON);
    assert.deepEqual(notes, ['FINAL · the expected crowd landed at 102.2']);
  });

  test('replay note', () => {
    const notes = statusNotes(play({ mode: 'replay', status: 'final' }), NOON);
    assert.equal(notes[0], 'PRACTICE · not scored');
    assert.equal(notes[1], "Compared with the crowd's final answer, 102.2.");
    assert.equal(
      statusNotes(play({ mode: 'replay', status: 'final', n: 1 }), NOON)[1],
      'Compared with the final crowd estimate, 102.2 (1 real player).'
    );
  });
});

describe('contrarianLine (V3-B #6, C1 exact counts)', () => {
  const side = (stronger: number, tied: number, sameSide: number, others: number) => ({ others, stronger, tied, sameSide });
  const line = (over: Partial<PlayResult>) => contrarianLine(play(over), 'Crime', 'Delicacy');

  test('20+ real players: percent of players, pole B lean', () => {
    // 29 others: 18 milder, 1 tied, 10 stronger → (18 + 0.5) / 29 = 64%
    assert.equal(line({ side: side(10, 1, 20, 29) }), 'You call it "Delicacy" more strongly than 64% of players.');
  });
  test('20+ real players: pole A lean counts toward "Crime"', () => {
    assert.equal(
      line({ take: 40, side: side(3, 0, 12, 29) }),
      'You call it "Crime" more strongly than 90% of players.'
    );
  });
  test('milder than most on your side: flipped, still true', () => {
    assert.equal(line({ take: 160, side: side(19, 1, 25, 29) }), '67% of players call it "Delicacy" even more strongly than you.');
  });
  test('never "100% of" or "0% of": near-extremes clamp to 99% / 1%', () => {
    // 299 others, 1 tied at your take, nobody stronger → the tie case, not a percent
    assert.equal(line({ n: 300, side: side(0, 1, 200, 299) }), 'Nobody calls it "Delicacy" more strongly than you so far.');
    // 1 stronger of 299 → 99.7% rounds to 100, shown as 99%
    assert.equal(line({ n: 300, side: side(1, 0, 200, 299) }), 'You call it "Delicacy" more strongly than 99% of players.');
    // 298 stronger, 1 milder → 0.3% milder, shown as "99% … even more strongly"
    assert.equal(line({ n: 300, side: side(298, 0, 299, 299) }), '99% of players call it "Delicacy" even more strongly than you.');
    for (const s of [side(0, 0, 10, 29), side(29, 0, 29, 29), side(1, 0, 29, 300), side(299, 0, 300, 300)]) {
      for (const status of ['live', 'final'] as const) {
        const text = line({ n: s.others + 1, side: s, status }) ?? '';
        assert.doesNotMatch(text, /\b(100|0)% of/);
      }
    }
  });
  test('most extreme on your side: "than everyone else" (+ "so far" only while live)', () => {
    assert.equal(line({ side: side(0, 0, 18, 29) }), 'You call it "Delicacy" more strongly than everyone else so far.');
    assert.equal(
      line({ side: side(0, 0, 18, 29), status: 'final' }),
      'You call it "Delicacy" more strongly than everyone else.'
    );
    assert.equal(
      line({ take: 12, n: 9, side: side(0, 0, 3, 8) }),
      'You call it "Crime" more strongly than everyone else so far.'
    );
  });
  test('least extreme on your side: "Everyone else … even more strongly"', () => {
    assert.equal(
      line({ take: 70, n: 9, side: side(8, 0, 8, 8) }),
      'Everyone else so far calls it "Crime" even more strongly than you.'
    );
    assert.equal(
      line({ take: 70, n: 9, side: side(8, 0, 8, 8), status: 'final' }),
      'Everyone else calls it "Crime" even more strongly than you.'
    );
  });
  test('nobody else on your side: "the only one"', () => {
    assert.equal(line({ take: 40, n: 12, side: side(0, 0, 0, 11) }), `You're the only one calling it "Crime" so far.`);
    assert.equal(
      line({ take: 40, n: 12, side: side(0, 0, 0, 11), status: 'final' }),
      `You're the only one calling it "Crime".`
    );
  });
  test('exactly one other player: "the other player"', () => {
    assert.equal(line({ n: 2, side: side(0, 0, 1, 1) }), 'You call it "Delicacy" more strongly than the other player so far.');
    assert.equal(
      line({ n: 2, side: side(1, 0, 1, 1), status: 'final' }),
      'The other player calls it "Delicacy" even more strongly than you.'
    );
    assert.equal(line({ n: 2, side: side(0, 1, 1, 1) }), 'You and the other player so far call it "Delicacy" equally strongly.');
    assert.equal(line({ n: 2, side: side(0, 0, 0, 1) }), `You're the only one calling it "Delicacy" so far.`);
  });
  test('5–19 real players: real counts, never the house prior', () => {
    assert.equal(
      line({ n: 8, side: side(2, 0, 5, 7) }),
      'You call it "Delicacy" more strongly than 5 of the 7 other players so far.'
    );
    assert.equal(
      line({ n: 8, side: side(5, 0, 6, 7), status: 'final' }),
      '5 of the 7 other players call it "Delicacy" even more strongly than you.'
    );
    assert.equal(
      line({ n: 8, side: side(1, 5, 7, 7) }),
      'You call it "Delicacy" more strongly than 1 of the 7 other players so far.'
    );
    // singular verb
    assert.equal(
      line({ n: 5, side: side(1, 3, 4, 4) }),
      '1 of the 4 other players so far calls it "Delicacy" even more strongly than you.'
    );
    // replays are not in the histogram: everyone is "other", and never "so far"
    assert.equal(
      line({ n: 7, side: side(2, 0, 5, 7), mode: 'replay', status: 'final' }),
      'You call it "Delicacy" more strongly than 5 of the 7 other players.'
    );
  });
  test('right in the middle → no line', () => {
    assert.equal(contrarianLine(play({ take: 102 }), 'A', 'B'), null);
  });
  test('hidden below 5 real players (side null)', () => {
    assert.equal(contrarianLine(play({ n: 3, side: null }), 'A', 'B'), null);
  });
});

describe('chart header and helpers (§6.4)', () => {
  test('C1 compact header: EST. under 20 real players, CROWD from 20', () => {
    assert.equal(chartHeader({ n: 3 }), "EVERYONE'S OPINIONS · EST. = middle");
    assert.equal(chartHeader({ n: 19 }), "EVERYONE'S OPINIONS · EST. = middle");
    assert.equal(chartHeader({ n: 20 }), "EVERYONE'S OPINIONS · CROWD = middle");
    assert.equal(chartHeader({ n: 214 }), "EVERYONE'S OPINIONS · CROWD = middle");
  });
  test('C1 subline keeps the honesty info (real count + house weight) under 20', () => {
    assert.equal(chartSubline(18), '18 real players + house estimate 36%');
    assert.equal(chartSubline(1), '1 real player + house estimate 91%');
    assert.equal(chartSubline(20), '20 players');
    assert.equal(chartSubline(214), '214 players');
  });
  test('C1 both legend lines stay short (≤ 40 chars before the swatch)', () => {
    for (const n of [0, 1, 7, 18, 19, 20, 214, 12345]) {
      assert.ok(chartHeader({ n }).length <= 40, chartHeader({ n }));
      assert.ok(chartSubline(n).length <= 40, chartSubline(n));
    }
  });
  test('C1 "?" help: bars always; stripes while the house weight is ≥ 10 %; red outline with guesses', () => {
    const tiny = chartHelp(3, false);
    assert.equal(tiny.length, 2);
    assert.match(tiny[0] ?? '', /^Bars = everyone's opinions\. EST\. = the middle/);
    assert.match(tiny[1] ?? '', /^Striped bars = our starting guess \(house estimate, \d+% of the weight now\)/);
    const mid = chartHelp(18, true);
    assert.equal(mid.length, 3);
    assert.equal(mid[2], 'Red outline = where players guessed the middle would be.');
    const big = chartHelp(500, true);
    assert.equal(big.length, 2);
    assert.match(big[0] ?? '', /CROWD = the middle/);
  });
  test('singular player', () => {
    assert.equal(plural(1, 'player'), '1 player');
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
      { real: 40, house: 40, guess: 0 },
      { real: 0, house: 20, guess: 0 },
    ]);
  });
  test('chartHeights of an empty chart', () => {
    assert.deepEqual(chartHeights([{ real: 0, house: 0 }], 80), [{ real: 0, house: 0, guess: 0 }]);
  });
  test('V3-B #9: guesses share the scale; a taller guess bin sets the max', () => {
    const bins = [
      { real: 2, house: 2 },
      { real: 0, house: 1 },
    ];
    assert.deepEqual(chartHeights(bins, 80, [1, 8]), [
      { real: 20, house: 20, guess: 10 },
      { real: 0, house: 10, guess: 80 },
    ]);
    assert.deepEqual(chartHeights(bins, 80, [2, 0]).map((h) => h.guess), [40, 0]);
    assert.equal(GUESS_LEGEND, 'guesses');
  });
  test('lamps', () => {
    assert.deepEqual(lamps(3, 5), [true, true, true, false, false]);
    assert.equal(lamps(12).filter(Boolean).length, 7);
    assert.equal(lamps(0).filter(Boolean).length, 0);
  });
});

describe('V3-B #8 next-day recap', () => {
  const y = () => {
    const v = init().yesterday;
    assert.ok(v);
    return v;
  };
  test('final score + top %', () => {
    assert.equal(recapLine(y()), 'Yesterday you scored 81 (final), top 13%');
  });
  test('small crowd or bottom half: rank of N instead of top %', () => {
    assert.equal(
      recapLine({ ...y(), yourRank: { rank: 2, of: 3, topPct: 67 } }),
      'Yesterday you scored 81 (final), #2 of 3'
    );
    assert.equal(
      recapLine({ ...y(), yourRank: { rank: 120, of: 186, topPct: 65 } }),
      'Yesterday you scored 81 (final), #120 of 186'
    );
  });
  test('no recap without a final ranked score', () => {
    assert.equal(recapLine({ ...y(), yourRank: null }), null);
    assert.equal(recapLine({ ...y(), yourFinal: null, yourRank: null }), null);
    assert.equal(recapLine(null), null);
  });
  test('splash: recap first, and the yesterday line drops the duplicate score', () => {
    const v = splashView(init(), NOON);
    assert.equal(v.recap, 'Yesterday you scored 81 (final), top 13%');
    assert.equal(v.yesterday, 'Yesterday: Reclining seat · the crowd landed at 99.4 (leans Rude)');
    const none = splashView(init({ yesterday: { ...y(), yourRank: null } }), NOON);
    assert.equal(none.recap, null);
    assert.match(none.yesterday ?? '', /you scored 81$/);
  });
});

describe('splash lines (§6.1)', () => {
  test('yesterday final', () => {
    assert.equal(
      yesterdayLine(init().yesterday),
      'Yesterday: Reclining seat · the crowd landed at 99.4 (leans Rude) · you scored 81'
    );
  });
  test('yesterday final with a tiny crowd is called an estimate', () => {
    const y = init().yesterday;
    assert.ok(y);
    assert.equal(
      yesterdayLine({ ...y, n: 4, yourFinal: null }),
      'Yesterday: Reclining seat · crowd estimate 99.4 (leans Rude)'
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
    assert.equal(v.played, 'You scored 84 so far · crowd now at 102.2');
    assert.deepEqual(v.markers, { take: 134, call: 130, t: 142 });
  });
  test('already played with under 20 real players: expected crowd (est.)', () => {
    const v = splashView(init({ play: play({ n: 1 }) }), NOON);
    assert.equal(v.played, 'You scored 84 so far · expected crowd 102.2 (est.)');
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
      init({ mode: 'replay', status: 'closed', play: play({ status: 'final', t: 150, points: 61 }) }),
      NOON
    );
    assert.equal(v.meta, 'OFF AIR · crowd landed at 103.0 · 214 players');
    assert.equal(v.played, 'You scored 61 · crowd landed at 103.0');
  });
  test('closed with a tiny crowd: estimate wording and real player count', () => {
    const v = splashView(
      init({
        mode: 'replay',
        status: 'closed',
        listeners: 2,
        play: play({ status: 'final', t: 150, points: 61, n: 2 }),
      }),
      NOON
    );
    assert.equal(v.meta, 'OFF AIR · crowd estimate 103.0 · 2 real players');
    assert.equal(v.played, 'You scored 61 · crowd estimate 103.0 (est.)');
  });
  test('header uses the per-install broadcast number, not the internal day', () => {
    const v = splashView(init({ no: 1 }), NOON);
    assert.equal(v.header, 'BROADCAST #1 · WED DEC 9');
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
      no: 2,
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
      no: 3,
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
      no: 1,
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
    // n = 4 real players: the final crowd is labelled an estimate.
    assert.equal(r.crowd, 'crowd est. 98.0 (right in the middle)');
    assert.equal(r.listeners, '4 real players');
    assert.equal(r.title, '#1 S');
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
