import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIN_COUNT,
  CURVE_DIV,
  EST_THRESHOLD,
  GREAT_GUESS_MIN,
  MISS_CUTOFF_MHZ,
  MISS_FLOOR,
  band,
  curve,
  isEstimate,
  pointsForSteps,
  blendMedian,
  clampGrid,
  formatFm,
  formula,
  fromMhz,
  furtherThan,
  histFromHash,
  histFromTakes,
  histTotal,
  histogramBars,
  houseWeight,
  isGridPos,
  leanText,
  listenerPins,
  offMhz,
  percentile,
  points,
  priorFromLean,
  priorPmf,
  readout,
  realMedian,
  signalBars,
  DRIFT_MIN_STEPS,
  blendSpread,
  driftSteps,
  emptyHist,
  liveScoreRange,
  scoreRange,
  sideCounts,
  GUESS_LAYER_MIN_N,
  TOP_PCT_MIN_N,
  finalRank,
  finalsCounts,
  guessBins,
} from './scoring.ts';

/** Prior used by the §3.2 worked examples: 50% / 20% → μ0 = 100, σ0 = 40. */
const PRIOR_50_20 = priorFromLean(50, 20);

/** Grid positions from MHz values. */
const fm = (...mhz: number[]) => mhz.map(fromMhz);

/** n = 30 at 100.0, 100.2 … 105.8 (step 0.2). */
const thirtyTakes = () => Array.from({ length: 30 }, (_, i) => 120 + 2 * i);

describe('§3.1 units', () => {
  test('p ↔ FM: 0 = 88.0, 100 = 98.0, 200 = 108.0', () => {
    assert.equal(formatFm(0), '88.0');
    assert.equal(formatFm(100), '98.0');
    assert.equal(formatFm(200), '108.0');
    assert.equal(formatFm(134), '101.4');
    assert.equal(fromMhz(101.4), 134);
    assert.equal(fromMhz(102.2), 142);
  });

  test('example: 55% / 25% → μ0 = 110 (99.0 FM), σ0 = 50 (5.0 MHz)', () => {
    const p = priorFromLean(55, 25);
    assert.deepEqual(p, { mu: 110, sigma: 50 });
    assert.equal(formatFm(p.mu), '99.0');
    assert.equal(p.sigma / 10, 5.0);
  });

  test('§4.1 FM = 88.0 + 0.2 × mean (pineapple 56 → 99.2)', () => {
    assert.equal(formatFm(priorFromLean(56, 26).mu), '99.2');
  });

  test('grid validation and clamping', () => {
    assert.equal(isGridPos(0), true);
    assert.equal(isGridPos(200), true);
    assert.equal(isGridPos(201), false);
    assert.equal(isGridPos(-1), false);
    assert.equal(isGridPos(1.5), false);
    assert.equal(isGridPos('3'), false);
    assert.equal(clampGrid(-7), 0);
    assert.equal(clampGrid(250), 200);
    assert.equal(clampGrid(133.6), 134);
  });
});

describe('§3.2 crowd target T', () => {
  test('prior pmf sums to 1 and peaks at μ0', () => {
    const p0 = priorPmf(100, 40);
    assert.equal(p0.length, 201);
    const sum = p0.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12);
    const max = Math.max(...p0);
    assert.equal(p0.indexOf(max), 100);
  });

  test('n = 0 → T = 100 (98.0 FM), house weight 100%', () => {
    const hist = histFromTakes([]);
    const t = blendMedian(hist, PRIOR_50_20);
    assert.equal(t, 100);
    assert.equal(formatFm(t), '98.0');
    assert.equal(houseWeight(0), 1);
  });

  test('n = 6 at 103.0 … 106.0 → T ≈ 134 (101.4 FM) ±1, house weight 63%', () => {
    const takes = fm(103.0, 104.0, 104.5, 105.0, 105.5, 106.0);
    assert.deepEqual(takes, [150, 160, 165, 170, 175, 180]);
    const hist = histFromTakes(takes);
    // Real median 104.75: the two middle takes are 104.5 and 105.0.
    assert.equal(realMedian(hist), 165);
    const t = blendMedian(hist, PRIOR_50_20);
    // DISCREPANCY (within the documented ±1 tolerance): the design table says
    // ≈ 134 (101.4 FM). With p0 normalised over 0..200 exactly as §3.2
    // specifies (Z = Σ p0 over the grid), the truncated tails push 1.2% of the
    // mass inward, and the cumulative house mass first reaches 8 (= W/2) at
    // x = 133 (101.3 FM). An untruncated normal would give 134.
    assert.equal(t, 133);
    assert.ok(Math.abs(t - 134) <= 1);
    assert.equal(Math.round(houseWeight(6) * 100), 63);
  });

  test('n = 30 at 100.0 … 105.8 → T ≈ 142 (102.2 FM), house weight 25%', () => {
    const takes = thirtyTakes();
    assert.equal(formatFm(takes[0] ?? -1), '100.0');
    assert.equal(formatFm(takes[29] ?? -1), '105.8');
    const hist = histFromTakes(takes);
    // Real median 102.9 = mean of 102.8 (148) and 103.0 (150).
    assert.equal(realMedian(hist), 148);
    const t = blendMedian(hist, PRIOR_50_20);
    assert.equal(t, 142);
    assert.equal(formatFm(t), '102.2');
    assert.equal(houseWeight(30), 0.25);
  });

  test('n = 300 (same shape, 10 at each step) → T ≈ 102.8 FM, house weight 3%', () => {
    const takes = thirtyTakes().flatMap((p) => new Array<number>(10).fill(p));
    assert.equal(takes.length, 300);
    const t = blendMedian(histFromTakes(takes), PRIOR_50_20);
    assert.equal(t, 148);
    assert.equal(formatFm(t), '102.8');
    assert.equal(Math.round(houseWeight(300) * 100), 3);
  });

  test('self-influence: at n = 0 one extreme take moves T by ≤ ≈0.5 MHz (σ0 = 4.0)', () => {
    const base = blendMedian(histFromTakes([]), PRIOR_50_20);
    const withTroll = blendMedian(histFromTakes([200]), PRIOR_50_20);
    const shift = withTroll - base;
    assert.equal(shift, 5); // exactly 0.5 MHz
    const low = blendMedian(histFromTakes([0]), PRIOR_50_20);
    assert.equal(base - low, 5);
  });

  test('self-influence: widest prior (sd 28% → σ0 = 5.6 MHz) ≈ 0.7 MHz', () => {
    const prior = priorFromLean(50, 28);
    const base = blendMedian(histFromTakes([]), prior);
    const shift = blendMedian(histFromTakes([200]), prior) - base;
    assert.equal(base, 100);
    assert.equal(shift, 7);
  });

  test('one troll moves the median by at most one rank', () => {
    const takes = thirtyTakes();
    const t = blendMedian(histFromTakes(takes), PRIOR_50_20);
    const trolled = blendMedian(histFromTakes([...takes, 0]), PRIOR_50_20);
    assert.ok(t - trolled <= 2 && t - trolled >= 0);
  });

  test('house weight k/(k+n): n = 10 → 50%; n = 215 → 0.044', () => {
    assert.equal(houseWeight(10), 0.5);
    assert.equal(Math.round(houseWeight(215) * 1000) / 1000, 0.044);
  });

  test('histFromHash parses Redis hash fields and ignores junk', () => {
    const hist = histFromHash({ '134': '3', '150': '7', x: '1', '999': '2', '5': '-1' });
    assert.equal(hist[134], 3);
    assert.equal(hist[150], 7);
    assert.equal(histTotal(hist), 10);
  });
});

describe('§3.3 points / band / bars (V3-A curve: 100·e^(−d²/8), floor 8 within 6 MHz)', () => {
  const T = fromMhz(102.2);

  test('d → points table (design §3.3)', () => {
    const table: [number, number][] = [
      [0, 100],
      [0.5, 97],
      [1, 88],
      [1.5, 75],
      [2, 61],
      [3, 32],
      [4, 14],
      [5, 8],
      [6, 8],
      [8, 0],
      [10, 0],
    ];
    for (const [d, pts] of table) {
      assert.equal(pointsForSteps(Math.round(d * 10)), pts, `d = ${d}`);
    }
  });

  test('flat near the target, then steep: curve(d) = 100·e^(−d²/8)', () => {
    assert.equal(curve(0), 100);
    assert.equal(Math.round(curve(2) * 100) / 100, 60.65);
    assert.equal(CURVE_DIV, 8);
  });

  test('floor 8 for a reasonable miss (d ≤ 6 MHz), 0 beyond', () => {
    assert.equal(MISS_FLOOR, 8);
    assert.equal(MISS_CUTOFF_MHZ, 6);
    assert.equal(pointsForSteps(46), 8); // curve 7.1 → floor
    assert.equal(pointsForSteps(60), 8); // d = 6.0, curve 1.1 → floor
    assert.equal(pointsForSteps(61), 0); // d = 6.1 → way off
    assert.equal(pointsForSteps(200), 0);
  });

  test('call 102.2 → d 0.0 → 100 × e^(−0.0²/8) = 100 · LOCKED ON', () => {
    const c = fromMhz(102.2);
    assert.equal(offMhz(c, T), 0);
    assert.equal(points(c, T), 100);
    assert.equal(band(100), 'LOCKED ON');
    assert.equal(formula(c, T).text, '100 × e^(−0.0²/8) = 100');
    assert.equal(signalBars(100), 5);
  });

  test('call 101.0 → d 1.2 → 84 · SOME STATIC (Close), 5 bars', () => {
    const c = fromMhz(101.0);
    assert.equal(offMhz(c, T), 1.2);
    assert.equal(points(c, T), 84);
    assert.equal(band(84), 'SOME STATIC');
    const f = formula(c, T);
    assert.equal(f.kind, 'curve');
    assert.equal(f.text, '100 × e^(−1.2²/8) = 84');
    assert.equal(signalBars(84), 5);
  });

  test('call 98.0 → d 4.2 → 11 · HEAVY STATIC', () => {
    const c = fromMhz(98.0);
    assert.equal(offMhz(c, T), 4.2);
    assert.equal(points(c, T), 11);
    assert.equal(band(11), 'HEAVY STATIC');
    assert.equal(formula(c, T).text, '100 × e^(−4.2²/8) = 11');
  });

  test('call 97.2 → d 5.0 → the 8-point floor', () => {
    const c = fromMhz(97.2);
    const f = formula(c, T);
    assert.equal(f.kind, 'floor');
    assert.equal(f.points, 8);
    assert.equal(f.text, '100 × e^(−5.0²/8) < 8 → 8 (floor)');
    assert.equal(band(8), 'HEAVY STATIC');
  });

  test('call 95.0 → d 7.2 → 0 · DEAD AIR', () => {
    const c = fromMhz(95.0);
    assert.equal(offMhz(c, T), 7.2);
    assert.equal(points(c, T), 0);
    assert.equal(band(0), 'DEAD AIR');
    assert.equal(signalBars(0), 0);
    const f = formula(c, T);
    assert.equal(f.kind, 'cutoff');
    assert.equal(f.points, 0);
    assert.equal(f.text, 'off by more than 6 MHz → 0');
  });

  test('points are symmetric', () => {
    assert.equal(points(130, 142), points(154, 142));
  });

  test('band edges match the curve: d 0.5 / 0.6, 1.0 / 1.1, 2.0 / 2.1, 6.0 / 6.1', () => {
    const at = (steps: number) => band(points(100 + steps, 100));
    assert.equal(at(5), 'LOCKED ON'); // 97
    assert.equal(at(6), 'CLEAR SIGNAL'); // 96
    assert.equal(at(10), 'CLEAR SIGNAL'); // 88
    assert.equal(at(11), 'SOME STATIC'); // 86
    assert.equal(at(20), 'SOME STATIC'); // 61
    assert.equal(at(21), 'HEAVY STATIC'); // 58
    assert.equal(at(60), 'HEAVY STATIC'); // 8 (floor)
    assert.equal(at(61), 'DEAD AIR'); // 0
  });

  test('"great guess" (≥ 80) means within 1.3 MHz', () => {
    assert.equal(GREAT_GUESS_MIN, 80);
    assert.ok(pointsForSteps(13) >= GREAT_GUESS_MIN);
    assert.ok(pointsForSteps(14) < GREAT_GUESS_MIN);
  });

  test('signal bars = ceil(points/20)', () => {
    assert.equal(signalBars(97), 5);
    assert.equal(signalBars(80), 4);
    assert.equal(signalBars(81), 5);
    assert.equal(signalBars(61), 4);
    assert.equal(signalBars(32), 2);
    assert.equal(signalBars(8), 1); // floor still shows one bar
  });

  test('§7.3 PlayResult example: take 134, call 130, T 136 → 96, CLEAR SIGNAL, 5 bars', () => {
    assert.equal(points(130, 136), 96);
    assert.equal(band(96), 'CLEAR SIGNAL');
    assert.equal(signalBars(96), 5);
  });

  test('crowd value is an estimate below 20 real players', () => {
    assert.equal(EST_THRESHOLD, 20);
    assert.equal(isEstimate(0), true);
    assert.equal(isEstimate(19), true);
    assert.equal(isEstimate(20), false);
  });
});

describe('§3.4 live vs final', () => {
  test('call 101.0: T_live 102.2 → 84 LIVE; T_final 103.0 → d 2.0 → 61 FINAL', () => {
    const call = fromMhz(101.0);
    assert.equal(points(call, fromMhz(102.2)), 84);
    assert.equal(offMhz(call, fromMhz(103.0)), 2.0);
    assert.equal(points(call, fromMhz(103.0)), 61);
  });
});

describe('§3.4 provisional score range (V3-B #2)', () => {
  test('blendSpread: the house prior alone is ~σ0 (truncated at the band edges)', () => {
    const s = blendSpread(emptyHist(), PRIOR_50_20);
    assert.ok(s > 36 && s < 40, `spread ${s}`);
    // A tight real crowd far outweighing the prior pulls the spread down.
    const tight = blendSpread(histFromTakes(Array.from({ length: 300 }, () => 150)), PRIOR_50_20);
    assert.ok(tight < 15, `tight ${tight}`);
  });

  test('driftSteps = round(√(π/2)·spread/√(n+k)), never below 0.2 MHz', () => {
    assert.equal(driftSteps(40, 0), Math.round((Math.sqrt(Math.PI / 2) * 40) / Math.sqrt(10)));
    assert.equal(driftSteps(40, 0), 16);
    assert.equal(driftSteps(40, 90), 5);
    assert.equal(driftSteps(40, 100_000), DRIFT_MIN_STEPS);
    assert.equal(driftSteps(0, 0), DRIFT_MIN_STEPS);
    // More real players → the crowd value can move less.
    assert.ok(driftSteps(30, 5) > driftSteps(30, 50));
  });

  test('scoreRange: lo = T moves away, hi = T moves toward the guess; contains the score now', () => {
    // Guess 4.1 MHz below T, drift ±1.5 MHz: T' ∈ [T−15, T+15].
    const r = scoreRange(59, 100, 15);
    assert.equal(r.hi, points(59, 85)); // 2.6 off
    assert.equal(r.lo, points(59, 115)); // 5.6 off → floor
    assert.equal(r.driftMhz, 1.5);
    assert.ok(r.lo <= points(59, 100) && points(59, 100) <= r.hi);
  });

  test('scoreRange: a guess inside the drift window can still reach 100', () => {
    const r = scoreRange(105, 100, 10);
    assert.equal(r.hi, 100);
    assert.equal(r.lo, points(105, 90));
  });

  test('scoreRange: clamped to the band edges', () => {
    const r = scoreRange(0, 5, 16);
    assert.equal(r.hi, 100);
    assert.equal(r.lo, points(0, 21));
    // Hopelessly far: 0 either way.
    const far = scoreRange(200, 100, 16);
    assert.deepEqual([far.lo, far.hi], [0, 0]);
  });

  test('liveScoreRange: wide with no real players, narrows as the crowd grows (§3.2 prior)', () => {
    const none = liveScoreRange(100, 100, emptyHist(), PRIOR_50_20);
    assert.equal(none.driftMhz, 1.5);
    assert.deepEqual([none.lo, none.hi], [points(100, 115), 100]);

    const h30 = histFromTakes(thirtyTakes());
    const t30 = blendMedian(h30, PRIOR_50_20);
    const r30 = liveScoreRange(t30, t30, h30, PRIOR_50_20);
    assert.equal(r30.driftMhz, 0.6);
    assert.ok(r30.hi - r30.lo < none.hi - none.lo);

    const h300 = histFromTakes(Array.from({ length: 10 }, thirtyTakes).flat());
    const t300 = blendMedian(h300, PRIOR_50_20);
    assert.equal(liveScoreRange(t300, t300, h300, PRIOR_50_20).driftMhz, DRIFT_MIN_STEPS / 10);
  });
});

describe('§3.5 take percentile', () => {
  test('hidden when n < 5', () => {
    assert.equal(percentile(histFromTakes([10, 20, 30, 40]), 40), null);
  });

  test('(#below + 0.5·#ties excluding you) / (n − 1)', () => {
    // n = 6, you at 150; two below, one other at 150, two above.
    const hist = histFromTakes([100, 120, 150, 150, 170, 180]);
    assert.equal(percentile(hist, 150), (2 + 0.5 * 1) / 5);
  });

  test('lowest and highest take', () => {
    const hist = histFromTakes([10, 20, 30, 40, 50]);
    assert.equal(percentile(hist, 10), 0);
    assert.equal(percentile(hist, 50), 1);
  });

  test('replay (take not in hist) divides by n', () => {
    const hist = histFromTakes([10, 20, 30, 40, 50]);
    assert.equal(percentile(hist, 35, false), 3 / 5);
  });

  test('"further than" flips for pole A, hidden at dead centre', () => {
    assert.equal(furtherThan(0.64, 150), 0.64);
    assert.equal(furtherThan(0.25, 40), 0.75);
    assert.equal(furtherThan(0.5, 102), null);
    assert.equal(furtherThan(null, 150), null);
  });
});

describe('C1 side counts for the contrarian line', () => {
  test('hidden when n < 5 or dead centre', () => {
    assert.equal(sideCounts(histFromTakes([150, 160, 170, 180]), 150), null);
    assert.equal(sideCounts(histFromTakes([100, 150, 160, 170, 180]), 100), null);
  });

  test('pole B: stronger = higher takes, ties and same side exclude you', () => {
    // you = 150; others: 30 (A), 100 (centre), 120 (B, milder), 150 (tie), 170, 190 (stronger)
    const hist = histFromTakes([30, 100, 120, 150, 150, 170, 190]);
    assert.deepEqual(sideCounts(hist, 150), { others: 6, stronger: 2, tied: 1, sameSide: 4 });
  });

  test('pole A: stronger = lower takes', () => {
    const hist = histFromTakes([10, 20, 40, 60, 150]);
    assert.deepEqual(sideCounts(hist, 20), { others: 4, stronger: 1, tied: 0, sameSide: 3 });
  });

  test('most extreme and only-one cases', () => {
    assert.deepEqual(sideCounts(histFromTakes([0, 30, 40, 50, 60]), 0), {
      others: 4,
      stronger: 0,
      tied: 0,
      sameSide: 4,
    });
    assert.deepEqual(sideCounts(histFromTakes([20, 150, 160, 170, 180]), 20), {
      others: 4,
      stronger: 0,
      tied: 0,
      sameSide: 0,
    });
  });

  test('replay (take not in hist): everyone is "other"', () => {
    assert.deepEqual(sideCounts(histFromTakes([10, 20, 30, 40, 150]), 35, false), {
      others: 5,
      stronger: 3,
      tied: 0,
      sameSide: 4,
    });
  });
});

describe('readout / lean text (§6.3)', () => {
  test('`101.4 FM · leans DELICACY` and dead centre within ±0.4', () => {
    assert.equal(readout(134, 'Crime', 'Delicacy'), '101.4 FM · leans DELICACY');
    assert.equal(readout(100, 'Crime', 'Delicacy'), '98.0 FM · dead centre');
    assert.equal(readout(96, 'Crime', 'Delicacy'), '97.6 FM · dead centre');
    assert.equal(readout(95, 'Crime', 'Delicacy'), '97.5 FM · leans CRIME');
    assert.equal(leanText(134, 'Crime', 'Delicacy'), 'leans Delicacy');
  });
});

describe('histogram bins and pins (§6.4, §7.2)', () => {
  test('20 bins; real counts and house mass add up', () => {
    const takes = [0, 9, 10, 134, 199, 200];
    const bins = histogramBars(histFromTakes(takes), PRIOR_50_20);
    assert.equal(bins.length, BIN_COUNT);
    assert.equal(bins[0]?.real, 2); // 0 and 9
    assert.equal(bins[1]?.real, 1); // 10
    assert.equal(bins[13]?.real, 1); // 134
    assert.equal(bins[19]?.real, 2); // 199 and 200 (108.0 joins the last bin)
    const house = bins.reduce((s, b) => s + b.house, 0);
    assert.ok(Math.abs(house - 10) < 0.01);
    // The prior (μ0 = 100) is symmetric: bins 9 and 10 straddle the peak.
    assert.ok((bins[10]?.house ?? 0) > (bins[0]?.house ?? 1));
  });

  test('pins list each take while n < 20, null from 20', () => {
    assert.deepEqual(listenerPins(histFromTakes([150, 120, 150])), [120, 150, 150]);
    assert.equal(listenerPins(histFromTakes(thirtyTakes())), null);
  });
});

describe('V3-B #9 guesses layer bins', () => {
  test('20 bins of 1 MHz, same binning as the opinion bars', () => {
    const bins = guessBins(histFromTakes([0, 9, 10, 142, 145, 200, 199]));
    assert.equal(bins.length, BIN_COUNT);
    assert.equal(bins[0], 2);
    assert.equal(bins[1], 1);
    assert.equal(bins[14], 2);
    assert.equal(bins[19], 2);
    assert.equal(bins.reduce((a, b) => a + b, 0), 7);
    assert.equal(GUESS_LAYER_MIN_N, 5);
  });
});

describe('V3-B #8 final standing', () => {
  test('finalsCounts ignores junk', () => {
    assert.deepEqual(finalsCounts([84, 84, 61, 100, -1, 101, 3.5]), { '84': 2, '61': 1, '100': 1 });
  });
  test('rank = 1 + strictly higher scores; ties share the better rank', () => {
    const c = finalsCounts([100, 84, 84, 61, 8, 8, 0, 0, 0, 0]);
    assert.deepEqual(finalRank(c, 100), { rank: 1, of: 10, topPct: 10 });
    assert.deepEqual(finalRank(c, 84), { rank: 2, of: 10, topPct: 20 });
    assert.deepEqual(finalRank(c, 61), { rank: 4, of: 10, topPct: 40 });
    assert.deepEqual(finalRank(c, 0), { rank: 7, of: 10, topPct: 70 });
  });
  test('top % rounds up (never flatters) and is at least 1', () => {
    const many = finalsCounts([100, ...Array.from({ length: 299 }, () => 50)]);
    assert.equal(finalRank(many, 100)?.topPct, 1);
    assert.equal(finalRank(finalsCounts([90, 80, 70]), 80)?.topPct, 67);
  });
  test('null when nobody is ranked or your score is not among them', () => {
    assert.equal(finalRank({}, 50), null);
    assert.equal(finalRank(finalsCounts([90, 80]), 85), null);
    assert.equal(TOP_PCT_MIN_N, 5);
  });
});
