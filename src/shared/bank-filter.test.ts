import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BANK, type Broadcast } from './broadcasts.ts';
import { FILTER, duplicatePairs, entryProblems, jaccard, subjectTokens } from './bank-filter.ts';

const base: Broadcast = {
  id: 'x1',
  theme: 'food',
  subject: 'Cold soup in winter',
  question: 'Wrong or right?',
  poleA: 'Wrong',
  poleB: 'Right',
  priorMean: 50,
  priorSd: 20,
};

describe('bank filter (§4.2) on every bundled entry', () => {
  const all = [...BANK.scheduled, ...BANK.reserve];

  test('every scheduled + reserve entry passes the per-entry filter', () => {
    for (const b of all) assert.deepEqual(entryProblems(b), [], `${b.id} ${b.subject}`);
  });

  test('no near-duplicate subjects across the whole bank', () => {
    assert.deepEqual(duplicatePairs(all), []);
  });

  test('reserve entries: strict pole limit (no exceptions) and ≥ 15 entries', () => {
    assert.ok(BANK.reserve.length >= 15);
    for (const b of BANK.reserve) {
      assert.ok(b.poleA.length <= FILTER.poleMax && b.poleB.length <= FILTER.poleMax, b.id);
    }
  });
});

describe('bank filter rules', () => {
  test('a plain everyday prompt passes', () => {
    assert.deepEqual(entryProblems(base), []);
  });

  test('one-sided or too narrow / too wide priors fail', () => {
    assert.equal(entryProblems({ ...base, priorMean: 19 }).length, 1);
    assert.equal(entryProblems({ ...base, priorMean: 81 }).length, 1);
    assert.equal(entryProblems({ ...base, priorSd: 11 }).length, 1);
    assert.equal(entryProblems({ ...base, priorSd: 29 }).length, 1);
    assert.deepEqual(entryProblems({ ...base, priorMean: 20, priorSd: 12 }), []);
    assert.deepEqual(entryProblems({ ...base, priorMean: 80, priorSd: 28 }), []);
  });

  test('length limits: subject 40, poles 18, no exceptions (C1)', () => {
    assert.equal(entryProblems({ ...base, subject: 'x'.repeat(41) }).length, 1);
    assert.equal(entryProblems({ ...base, poleB: 'Nineteen chars long' }).length, 1);
    assert.equal(entryProblems({ ...base, poleB: 'Avoiding the problem' }).length, 1);
    assert.deepEqual(entryProblems({ ...base, poleB: 'Declaration of war' }), []);
  });

  test('blocked topics and Reddit-themed prompts fail; the "declaration of war" idiom is allowed', () => {
    assert.match(entryProblems({ ...base, subject: 'Wine with dinner' }).join(), /blocked topic/);
    assert.match(entryProblems({ ...base, poleA: 'Political' }).join(), /blocked topic/);
    assert.match(entryProblems({ ...base, subject: 'Karma farming' }).join(), /Reddit-themed/);
    assert.match(entryProblems({ ...base, subject: 'Snoo plushies' }).join(), /Reddit-themed/);
    assert.match(entryProblems({ ...base, subject: 'Posting on r/pics' }).join(), /Reddit-themed/);
    assert.deepEqual(entryProblems({ ...base, poleB: 'Declaration of war' }), []);
    assert.match(entryProblems({ ...base, poleB: 'Act of war' }).join(), /blocked topic/);
  });

  test('Jaccard on normalised subject tokens flags near-duplicates', () => {
    const a = subjectTokens('Pineapple on pizza');
    assert.deepEqual([...a], ['pineapple', 'pizza']);
    assert.equal(jaccard(a, subjectTokens('Pizza with pineapple')), 1);
    assert.equal(jaccard(a, subjectTokens('Cold pizza for breakfast')), 0.25);
    const dup = duplicatePairs([base, { ...base, id: 'x2', subject: 'Cold soup during winter' }]);
    assert.equal(dup.length, 1);
  });
});
