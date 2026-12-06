import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { type ShareInput, appShareText, sanitizeWhy, shareText } from './share.ts';

describe('sanitizeWhy (§7.3 share step 2, §9.3)', () => {
  test('trims and collapses newlines', () => {
    assert.deepEqual(sanitizeWhy('  ham\n\nis  fine \r\n'), { ok: true, why: 'ham is fine' });
  });

  test('strips leading # and > (headings, quotes)', () => {
    assert.deepEqual(sanitizeWhy('## > loud'), { ok: true, why: 'loud' });
  });

  test('141 chars are truncated to 140', () => {
    const r = sanitizeWhy('a'.repeat(141));
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.why.length, 140);
  });

  test('URLs are rejected', () => {
    for (const s of ['see https://x.y', 'www.example.org', 'go to example.com now', '[a](b)']) {
      assert.equal(sanitizeWhy(s).ok, false, s);
    }
  });

  test('missing why is fine, non-string is not', () => {
    assert.deepEqual(sanitizeWhy(undefined), { ok: true, why: '' });
    assert.equal(sanitizeWhy(42).ok, false);
  });
});

describe('share text (§6.5)', () => {
  const s: ShareInput = {
    day: 3,
    subject: 'Pineapple on pizza',
    poleA: 'Crime',
    poleB: 'Delicacy',
    take: 134,
    call: 130,
    points: 76,
    bars: 4,
    statusLabel: 'LIVE',
    streak: 4,
    why: "Pineapple is just ham's sidekick, let it work.",
  };

  test('user reply matches the design layout', () => {
    assert.equal(
      shareText(s),
      [
        '📻 HIVEMIND FM #3 · Pineapple on pizza',
        'My take: 101.4 FM (leans Delicacy)',
        'Crowd call: >!101.0 FM → 76 pts (LIVE)!<',
        '▮▮▮▮▯ · 🔥 4-day streak',
        `"Pineapple is just ham's sidekick, let it work."`,
      ].join('\n\n')
    );
  });

  test('no why, no streak → shorter text', () => {
    const t = shareText({ ...s, why: '', streak: 0 });
    assert.ok(!t.includes('"'));
    assert.ok(!t.includes('🔥'));
  });

  test('app fallback has structured text only', () => {
    assert.equal(
      appShareText('abc', s),
      'u/abc tuned in: take 101.4 FM (leans Delicacy) · >!76 pts!< · 🔥4'
    );
    assert.ok(!appShareText('abc', s).includes('sidekick'));
  });
});
