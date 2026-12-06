import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BAND_LABEL,
  bandLabel,
  contrastLine,
  crowdIsAt,
  crowdMarker,
  crowdTag,
  estimateLine,
  housePct,
  leanPlain,
  revealHint,
  revealSentence,
  whyPlaceholder,
} from './copy.ts';
import { band } from './scoring.ts';

const A = 'Sad leftovers';
const B = 'Elite breakfast';

describe('bandLabel (plain score labels)', () => {
  test('every band has a plain label', () => {
    // V3-A thresholds: Spot on d ≤ 0.5, Very close d ≤ 1.0, Close d ≤ 2.0, Not quite d ≤ 6.0.
    assert.equal(bandLabel(band(100)), 'Spot on!');
    assert.equal(bandLabel(band(97)), 'Spot on!');
    assert.equal(bandLabel(band(96)), 'Very close');
    assert.equal(bandLabel(band(88)), 'Very close');
    assert.equal(bandLabel(band(86)), 'Close');
    assert.equal(bandLabel(band(61)), 'Close');
    assert.equal(bandLabel(band(58)), 'Not quite');
    assert.equal(bandLabel(band(8)), 'Not quite');
    assert.equal(bandLabel(band(0)), 'Way off');
    assert.equal(Object.keys(BAND_LABEL).length, 5);
  });
});

describe('revealSentence (lead line of the reveal)', () => {
  test('settled, real crowd (≥ 20 players): 95.6 vs 99.7, off by 4.1', () => {
    assert.equal(
      revealSentence(76, 117, false, 40),
      'You guessed the crowd at 95.6. The crowd landed at 99.7. Off by 4.1.'
    );
  });
  test('live, real crowd says "so far"', () => {
    assert.equal(
      revealSentence(76, 117, true, 40),
      'You guessed the crowd at 95.6. The crowd is at 99.7 so far. Off by 4.1.'
    );
  });
  test('house estimate (< 20 real players): "expected crowd", live and settled', () => {
    assert.equal(
      revealSentence(76, 117, true, 1),
      'You guessed the crowd at 95.6. The expected crowd is at 99.7 for now. Off by 4.1.'
    );
    assert.equal(
      revealSentence(76, 117, false, 19),
      'You guessed the crowd at 95.6. The expected crowd landed at 99.7. Off by 4.1.'
    );
  });
  test('a perfect guess', () => {
    assert.equal(
      revealSentence(142, 142, false, 20),
      'You guessed the crowd at 102.2. The crowd landed at 102.2. Exactly right!'
    );
  });
  test('guess above the crowd is still a positive distance', () => {
    assert.match(revealSentence(150, 100, false, 50), /Off by 5\.0\.$/);
  });
});

describe('house estimate vs real players (V3-A P0-1)', () => {
  test('crowd tag: EST. below 20 real players, CROWD from 20', () => {
    assert.equal(crowdTag(0), 'EST.');
    assert.equal(crowdTag(19), 'EST.');
    assert.equal(crowdTag(20), 'CROWD');
    assert.equal(crowdMarker(117, 1), 'EST. 99.7');
    assert.equal(crowdMarker(142, 25), 'CROWD 102.2');
  });
  test('honest line uses the real blend weight k / (k + n)', () => {
    assert.equal(housePct(1), 91); // 10 / 11
    assert.equal(housePct(0), 100);
    assert.equal(housePct(10), 50);
    assert.equal(estimateLine(1), '1 real player · house estimate 91% of weight');
    assert.equal(estimateLine(6), '6 real players · house estimate 63% of weight');
    assert.equal(estimateLine(0), '0 real players · house estimate 100% of weight');
    assert.equal(estimateLine(20), null);
  });
  test('crowdIsAt phrases', () => {
    assert.equal(crowdIsAt(117, 3, true), 'the expected crowd is at 99.7 for now');
    assert.equal(crowdIsAt(117, 3, false), 'the expected crowd landed at 99.7');
    assert.equal(crowdIsAt(117, 30, true), 'the crowd is at 99.7 so far');
    assert.equal(crowdIsAt(117, 30, false), 'the crowd landed at 99.7');
  });
});

describe('contrastLine (your opinion vs the crowd)', () => {
  test('opposite sides', () => {
    assert.equal(contrastLine(40, 160, A, B, 50), 'You lean Sad leftovers; most people lean Elite breakfast.');
    assert.equal(contrastLine(160, 40, A, B, 50), 'You lean Elite breakfast; most people lean Sad leftovers.');
  });
  test('same side', () => {
    assert.equal(contrastLine(150, 130, A, B, 50), 'You and most people both lean Elite breakfast.');
  });
  test('middle cases', () => {
    assert.equal(contrastLine(100, 160, A, B, 50), "You're right in the middle; most people lean Elite breakfast.");
    assert.equal(contrastLine(40, 102, A, B, 50), 'You lean Sad leftovers; most people are right in the middle.');
    assert.equal(contrastLine(98, 103, A, B, 50), 'You and most people are both right in the middle.');
  });
  test('estimate (< 20 real players): "Expected crowd leans …", never "most people"', () => {
    assert.equal(contrastLine(40, 160, A, B, 2), 'You lean Sad leftovers. Expected crowd leans Elite breakfast.');
    assert.equal(contrastLine(40, 100, A, B, 1), 'You lean Sad leftovers. Expected crowd is right in the middle.');
    assert.equal(contrastLine(100, 160, A, B, 19), "You're right in the middle. Expected crowd leans Elite breakfast.");
    assert.equal(contrastLine(160, 150, A, B, 4), 'You and the expected crowd both lean Elite breakfast.');
    assert.equal(contrastLine(98, 103, A, B, 4), 'You and the expected crowd are both right in the middle.');
    assert.ok(!contrastLine(40, 160, A, B, 19).includes('most people'));
    assert.ok(contrastLine(40, 160, A, B, 20).includes('most people'));
  });
});

describe('revealHint (V3-B #7: one merged hint line)', () => {
  const base = 'Striped bars = our starting guess. They fade as real players join.';
  test('tiny live crowd: striped bars + check back later, in one line', () => {
    assert.equal(revealHint(1, true), `${base} Check back later today.`);
    assert.equal(revealHint(4, true), `${base} Check back later today.`);
  });
  test('no "check back" from 5 players or once the day is over', () => {
    assert.equal(revealHint(5, true), base);
    assert.equal(revealHint(2, false), base);
  });
  test('gone once the house estimate is under 10 % (n > 90)', () => {
    assert.equal(revealHint(90, true), base);
    assert.equal(revealHint(91, true), null);
    assert.equal(revealHint(300, false), null);
  });
});

describe('leanPlain and whyPlaceholder', () => {
  test('lean in plain words, poles as given', () => {
    assert.equal(leanPlain(160, A, B), 'leans Elite breakfast');
    assert.equal(leanPlain(20, A, B), 'leans Sad leftovers');
    assert.equal(leanPlain(102, A, B), 'right in the middle');
  });
  test('placeholder follows your own lean', () => {
    assert.equal(whyPlaceholder(160, A, B), 'e.g. "Elite breakfast, no contest"');
    assert.equal(whyPlaceholder(20, A, B), 'e.g. "Sad leftovers, no contest"');
    assert.equal(whyPlaceholder(100, A, B), 'e.g. "honestly, it depends on the day"');
  });
});
