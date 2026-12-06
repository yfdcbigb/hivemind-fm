import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BAND_LABEL,
  bandLabel,
  contrastLine,
  houseNote,
  leanPlain,
  revealSentence,
  tinyCrowdNote,
  whyPlaceholder,
} from './copy.ts';
import { band } from './scoring.ts';

const A = 'Sad leftovers';
const B = 'Elite breakfast';

describe('bandLabel (plain score labels)', () => {
  test('every band has a plain label', () => {
    assert.equal(bandLabel(band(100)), 'Spot on!');
    assert.equal(bandLabel(band(96)), 'Spot on!');
    assert.equal(bandLabel(band(85)), 'Very close');
    assert.equal(bandLabel(band(60)), 'Close');
    assert.equal(bandLabel(band(18)), 'Not quite');
    assert.equal(bandLabel(band(0)), 'Way off');
    assert.equal(Object.keys(BAND_LABEL).length, 5);
  });
});

describe('revealSentence (lead line of the reveal)', () => {
  test('the M2-C example: 95.6 vs 99.7, off by 4.1', () => {
    assert.equal(
      revealSentence(76, 117, false),
      'You guessed the crowd at 95.6. The crowd actually landed at 99.7. Off by 4.1.'
    );
  });
  test('live days say "(so far)"', () => {
    assert.equal(
      revealSentence(76, 117, true),
      'You guessed the crowd at 95.6. The crowd actually landed at 99.7 (so far). Off by 4.1.'
    );
  });
  test('a perfect guess', () => {
    assert.equal(
      revealSentence(142, 142, false),
      'You guessed the crowd at 102.2. The crowd actually landed at 102.2. Exactly right!'
    );
  });
  test('guess above the crowd is still a positive distance', () => {
    assert.match(revealSentence(150, 100, false), /Off by 5\.0\.$/);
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
  test('tiny crowd: "the crowd so far" (singular verb)', () => {
    assert.equal(contrastLine(40, 160, A, B, 2), 'You lean Sad leftovers; the crowd so far leans Elite breakfast.');
    assert.equal(contrastLine(40, 100, A, B, 1), 'You lean Sad leftovers; the crowd so far is right in the middle.');
    assert.equal(contrastLine(160, 150, A, B, 4), 'You and the crowd so far both lean Elite breakfast.');
  });
});

describe('tiny crowd and house notes', () => {
  test('tiny crowd only on a live day with < 5 players', () => {
    assert.match(tinyCrowdNote(1, true) ?? '', /^You're one of the first listeners\./);
    assert.ok(tinyCrowdNote(4, true));
    assert.equal(tinyCrowdNote(5, true), null);
    assert.equal(tinyCrowdNote(2, false), null);
  });
  test('house note only while the house estimate matters (≥ 10 %)', () => {
    assert.ok(houseNote(0.91));
    assert.ok(houseNote(0.1));
    assert.equal(houseNote(0.0446), null);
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
