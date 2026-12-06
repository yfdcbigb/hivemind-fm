import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BANK,
  LIMITS,
  type Broadcast,
  broadcastTitle,
  chooseBroadcast,
  defaultQuestion,
  parseBroadcastJson,
  parseQueuedBroadcast,
  validateBroadcast,
} from './broadcasts.ts';
import { formatFm, priorFromLean } from './scoring.ts';

/** Design §4.1 table: # → [subject, poleA, poleB, mean, sd, FM]. */
const TABLE: Array<[string, string, string, number, number, string]> = [
  ['Cereal is a soup', 'Absolutely not', 'Technically yes', 28, 22, '93.6'],
  ['Reclining your seat on a plane', 'Totally fine', 'Rude', 52, 24, '98.4'],
  ['Pineapple on pizza', 'Crime', 'Delicacy', 56, 26, '99.2'],
  ['Replying "k." to a long message', 'Totally fine', 'Declaration of war', 74, 16, '102.8'],
  ['Watching shows with subtitles on', 'Distracting', 'Essential', 64, 20, '100.8'],
  ['Wearing shoes inside the house', 'Normal', 'Unthinkable', 58, 28, '99.6'],
  ['Holiday music in early November', 'Way too early', 'Right on time', 38, 24, '95.6'],
  ['Mint chocolate chip ice cream', 'Toothpaste', 'Top tier', 60, 22, '100.0'],
  ['Clapping when the plane lands', 'Wholesome', 'Cringe', 58, 24, '99.6'],
  ['Leaving dishes to "soak" overnight', 'Valid technique', 'Avoiding the problem', 66, 20, '101.2'],
  ['Voice messages instead of texting', 'Thoughtful', 'Hostile', 62, 20, '100.4'],
  ['Spoilers one week after release', 'Fair game', 'Still off-limits', 48, 24, '97.6'],
  ['Socks with sandals', 'Fashion crime', 'Peak comfort', 46, 26, '97.2'],
  ['Fruitcake as a gift', 'Doorstop', 'Treasure', 30, 20, '94.0'],
  ['A hot dog is a sandwich', 'No way', 'Obviously', 34, 24, '94.8'],
  ['Talking to pets in a baby voice', 'Embarrassing', 'Mandatory', 78, 14, '103.6'],
  ['Toilet paper roll hung "under"', 'Wrong', 'Correct', 22, 18, '92.4'],
  ['Read receipts turned on', 'Honest', 'Passive-aggressive', 45, 24, '97.0'],
  ['Rewatching the same comfort show again', 'Stuck in a rut', 'Self-care', 72, 18, '102.4'],
  ['Showering at night instead of morning', 'Gross', 'Superior', 50, 28, '98.0'],
  ["New Year's resolutions", 'Pointless', 'Worth it', 45, 22, '97.0'],
];

describe('broadcasts.json (§4.1)', () => {
  test('21 scheduled entries, unique days 1–21, ids b001–b021', () => {
    assert.equal(BANK.scheduled.length, 21);
    assert.deepEqual(
      BANK.scheduled.map((b) => b.day),
      Array.from({ length: 21 }, (_, i) => i + 1)
    );
    assert.deepEqual(
      BANK.scheduled.map((b) => b.id),
      Array.from({ length: 21 }, (_, i) => `b${String(i + 1).padStart(3, '0')}`)
    );
  });

  test('every entry matches the design table, incl. prior FM = 88.0 + 0.2 × mean', () => {
    TABLE.forEach(([subject, poleA, poleB, mean, sd, fmText], i) => {
      const b = BANK.scheduled[i];
      assert.ok(b, `entry ${i + 1}`);
      assert.equal(b.subject, subject);
      assert.equal(b.poleA, poleA);
      assert.equal(b.poleB, poleB);
      assert.equal(b.priorMean, mean);
      assert.equal(b.priorSd, sd);
      assert.equal(formatFm(priorFromLean(b.priorMean, b.priorSd).mu), fmText);
    });
  });

  test('≥ 15 reserve entries with priors, unique ids across the bank', () => {
    assert.ok(BANK.reserve.length >= 15);
    const ids = [...BANK.scheduled, ...BANK.reserve].map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('limits: subject ≤ 40, poles ≤ 20, priorSd 12–28, reserve 20 ≤ mean ≤ 80', () => {
    // DISCREPANCY: §4.1 says poles ≤ 18 chars, but its own table has
    // "Avoiding the problem" (20 chars), named as the longest pole to test.
    // The data is kept exactly as listed; the limit is 20.
    assert.equal('Avoiding the problem'.length, 20);
    for (const b of [...BANK.scheduled, ...BANK.reserve]) {
      assert.deepEqual(validateBroadcast(b), [], b.id);
      assert.ok(b.subject.length <= LIMITS.subject, b.id);
    }
    for (const b of BANK.reserve) {
      assert.ok(b.priorMean >= 20 && b.priorMean <= 80, b.id);
    }
  });

  test('pineapple matches the §4.1 JSON example', () => {
    const b = BANK.scheduled[2];
    assert.deepEqual(b, {
      id: 'b003',
      day: 3,
      theme: 'food',
      subject: 'Pineapple on pizza',
      question: 'Crime or delicacy?',
      poleA: 'Crime',
      poleB: 'Delicacy',
      priorMean: 56,
      priorSd: 26,
    });
  });

  test('post title (§7.3)', () => {
    const b = BANK.scheduled[2];
    assert.ok(b);
    assert.equal(
      broadcastTitle(3, b),
      '📻 HIVEMIND FM #3 — Pineapple on pizza: Crime or Delicacy?'
    );
    assert.equal(
      broadcastTitle(40, b, true),
      '📻 HIVEMIND FM #40 — RERUN · Pineapple on pizza: Crime or Delicacy?'
    );
  });
});

describe('pickBroadcast resolution order (§4.3)', () => {
  const queued: Broadcast = {
    id: 'q5-x',
    theme: 'queued',
    subject: 'Queued topic',
    question: 'A or b?',
    poleA: 'A',
    poleB: 'B',
    priorMean: 50,
    priorSd: 20,
  };

  test('1. queued override wins over the bundled day', () => {
    const pick = chooseBroadcast(5, { queued, used: {} });
    assert.equal(pick.source, 'queue');
    assert.equal(pick.broadcast.id, 'q5-x');
  });

  test('2. bundled entry with day == N', () => {
    const pick = chooseBroadcast(5, { queued: null, used: {} });
    assert.equal(pick.source, 'scheduled');
    assert.equal(pick.broadcast.id, 'b005');
  });

  test('3. next unused reserve entry after day 21', () => {
    assert.equal(chooseBroadcast(22, { queued: null, used: {} }).broadcast.id, 'r001');
    const pick = chooseBroadcast(23, { queued: null, used: { r001: 22 } });
    assert.equal(pick.source, 'reserve');
    assert.equal(pick.broadcast.id, 'r002');
  });

  test('4. rerun: the oldest broadcast aired ≥ 30 days ago', () => {
    const used: Record<string, number> = {};
    BANK.scheduled.forEach((b) => (used[b.id] = b.day));
    BANK.reserve.forEach((b, i) => (used[b.id] = 22 + i));
    const pick = chooseBroadcast(45, { queued: null, used });
    assert.equal(pick.source, 'rerun');
    assert.equal(pick.broadcast.id, 'b001');
    assert.equal(pick.rerunOfDay, 1);
    // b001 re-aired on day 45 → next rerun is b002.
    const next = chooseBroadcast(46, { queued: null, used: { ...used, b001: 45 } });
    assert.equal(next.broadcast.id, 'b002');
  });

  test('never blank: if nothing is ≥ 30 days old, rotate through the bank', () => {
    const used: Record<string, number> = {};
    [...BANK.scheduled, ...BANK.reserve].forEach((b) => (used[b.id] = 100));
    const pick = chooseBroadcast(101, { queued: null, used });
    assert.equal(pick.source, 'rerun');
    assert.ok(pick.broadcast.id);
  });
});

describe('queue form parsing', () => {
  const base = {
    day: 9,
    subject: 'Cold brew in winter',
    poleA: 'Madness',
    poleB: 'Year-round',
    priorMean: 55,
    priorSd: 20,
  };

  test('valid values → broadcast with default question', () => {
    const r = parseQueuedBroadcast(base, 5, 'abc');
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.day, 9);
    assert.equal(r.broadcast.id, 'q9-abc');
    assert.equal(r.broadcast.question, 'Madness or year-round?');
  });

  test('numbers as strings are accepted', () => {
    const r = parseQueuedBroadcast({ ...base, day: '9', priorMean: '40', priorSd: '15' }, 5, 'a');
    assert.ok(r.ok);
  });

  test('past day, long subject, bad sd are rejected', () => {
    assert.equal(parseQueuedBroadcast({ ...base, day: 4 }, 5, 'a').ok, false);
    assert.equal(parseQueuedBroadcast({ ...base, subject: 'x'.repeat(41) }, 5, 'a').ok, false);
    assert.equal(parseQueuedBroadcast({ ...base, priorSd: 40 }, 5, 'a').ok, false);
    assert.equal(parseQueuedBroadcast({ ...base, poleB: '' }, 5, 'a').ok, false);
  });

  test('defaultQuestion and JSON round trip', () => {
    assert.equal(defaultQuestion('Crime', 'Delicacy'), 'Crime or delicacy?');
    const b = BANK.reserve[0];
    assert.ok(b);
    assert.deepEqual(parseBroadcastJson(JSON.stringify(b)), b);
    assert.equal(parseBroadcastJson('not json'), null);
    assert.equal(parseBroadcastJson('{"id":"x"}'), null);
    assert.equal(parseBroadcastJson(undefined), null);
  });
});
