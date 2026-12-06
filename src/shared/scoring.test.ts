import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIN_COUNT,
  band,
  barsText,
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

describe('§3.3 points / band / bars', () => {
  const T = fromMhz(102.2);

  test('call 102.2 → d 0.0 → 100 − 20 × 0.0 = 100 · LOCKED ON', () => {
    const c = fromMhz(102.2);
    assert.equal(offMhz(c, T), 0);
    assert.equal(points(c, T), 100);
    assert.equal(band(100), 'LOCKED ON');
    assert.equal(formula(c, T).text, '100 − 20 × 0.0 = 100');
    assert.equal(signalBars(100), 5);
  });

  test('call 101.0 → d 1.2 → 100 − 20 × 1.2 = 76 · SOME STATIC (▮▮▮▮▯)', () => {
    const c = fromMhz(101.0);
    assert.equal(offMhz(c, T), 1.2);
    assert.equal(points(c, T), 76);
    assert.equal(band(76), 'SOME STATIC');
    assert.equal(formula(c, T).text, '100 − 20 × 1.2 = 76');
    assert.equal(signalBars(76), 4);
    assert.equal(barsText(4), '▮▮▮▮▯');
  });

  test('call 98.0 → d 4.2 → 100 − 20 × 4.2 = 16 · HEAVY STATIC', () => {
    const c = fromMhz(98.0);
    assert.equal(offMhz(c, T), 4.2);
    assert.equal(points(c, T), 16);
    assert.equal(band(16), 'HEAVY STATIC');
    assert.equal(formula(c, T).text, '100 − 20 × 4.2 = 16');
  });

  test('call 95.0 → d 7.2 → 0 · DEAD AIR', () => {
    const c = fromMhz(95.0);
    assert.equal(offMhz(c, T), 7.2);
    assert.equal(points(c, T), 0);
    assert.equal(band(0), 'DEAD AIR');
    assert.equal(signalBars(0), 0);
    const f = formula(c, T);
    assert.equal(f.raw, -44);
    assert.equal(f.points, 0);
    assert.equal(f.text, '100 − 20 × 7.2 < 0 → 0');
  });

  test('points = max(0, 100 − 2·|call − T|) is symmetric', () => {
    assert.equal(points(130, 142), points(154, 142));
  });

  test('band edges at d = 0.2, 0.3, 1.0, 1.1, 2.5, 2.6, 4.9, 5.0', () => {
    const at = (steps: number) => band(points(100 + steps, 100));
    assert.equal(at(2), 'LOCKED ON'); // 96
    assert.equal(at(3), 'CLEAR SIGNAL'); // 94
    assert.equal(at(10), 'CLEAR SIGNAL'); // 80
    assert.equal(at(11), 'SOME STATIC'); // 78
    assert.equal(at(25), 'SOME STATIC'); // 50
    assert.equal(at(26), 'HEAVY STATIC'); // 48
    assert.equal(at(49), 'HEAVY STATIC'); // 2
    assert.equal(at(50), 'DEAD AIR'); // 0
  });

  test('signal bars = ceil(points/20): table ranges', () => {
    assert.equal(signalBars(96), 5); // LOCKED ON
    assert.equal(signalBars(80), 4); // CLEAR SIGNAL (80) ▮▮▮▮▯
    assert.equal(signalBars(82), 5); // CLEAR SIGNAL (≥ 81) ▮▮▮▮▮
    assert.equal(signalBars(50), 3); // SOME STATIC ▮▮▮▯▯
    assert.equal(signalBars(78), 4); // SOME STATIC ▮▮▮▮▯
    assert.equal(signalBars(2), 1); // HEAVY STATIC ▮▯▯▯▯
    assert.equal(signalBars(48), 3); // HEAVY STATIC ▮▮▮▯▯
  });

  test('§7.3 PlayResult example: take 134, call 130, T 136 → 88, CLEAR SIGNAL, 5 bars', () => {
    assert.equal(points(130, 136), 88);
    assert.equal(band(88), 'CLEAR SIGNAL');
    assert.equal(signalBars(88), 5);
  });
});

describe('§3.4 live vs final', () => {
  test('call 101.0: T_live 102.2 → 76 LIVE; T_final 103.0 → d 2.0 → 60 FINAL', () => {
    const call = fromMhz(101.0);
    assert.equal(points(call, fromMhz(102.2)), 76);
    assert.equal(offMhz(call, fromMhz(103.0)), 2.0);
    assert.equal(points(call, fromMhz(103.0)), 60);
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
