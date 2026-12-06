import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type ShareInput,
  appShareText,
  escapeMarkdown,
  isSettled,
  sanitizeWhy,
  scoreGlyphs,
  shareText,
  unescapeMarkdown,
} from './share.ts';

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

describe('share text (V3-A: Wordle-style, no answer leaks before settlement)', () => {
  // T = 102.2 (142), guess 101.0 (130) → d 1.2 → 84 pts; opinion 101.4 (134).
  const s: ShareInput = {
    no: 12,
    subject: 'Pineapple on pizza',
    poleA: 'Crime',
    poleB: 'Delicacy',
    take: 134,
    call: 130,
    t: 142,
    n: 30,
    points: 84,
    statusLabel: 'LIVE',
    streak: 4,
    why: "Pineapple is just ham's sidekick, let it work.",
  };

  /** Every one-decimal number in a text (FM values look like 101.0). */
  const decimals = (text: string): string[] => text.match(/\d+\.\d/g) ?? [];

  test('live user reply: headline, miss distance, lean, streak, why, call to action', () => {
    assert.equal(
      shareText(s),
      [
        'HIVEMIND FM #12 📻 🟩🟩🟩🟩🟩 84 pts',
        'Pineapple on pizza · Missed the crowd by 1.2 MHz (so far)',
        'I lean Delicacy · 🔥 4-day streak',
        `"Pineapple is just ham's sidekick, let it work."`,
        'Can you read the room? Play in the post above.',
      ].join('\n\n')
    );
  });

  test('before settlement: no crowd value, no guess, no spoiler tags, no direction', () => {
    for (const label of ['LIVE']) {
      for (const text of [shareText({ ...s, statusLabel: label }), appShareText('abc', { ...s, statusLabel: label })]) {
        assert.ok(!text.includes('102.2'), text);
        assert.ok(!text.includes('101.0'), text);
        assert.ok(!text.includes('>!') && !text.includes('!<'), text);
        // The only decimal number is the absolute miss distance.
        assert.deepEqual(decimals(text), ['1.2'], text);
        assert.ok(!/\b(too high|too low|higher|lower|left of|right of|under|over)\b/i.test(text), text);
      }
    }
  });

  test('a guess on the other side gives the same text (direction cannot be derived)', () => {
    const other = { ...s, call: 154 }; // 103.4, also 1.2 off
    assert.equal(shareText(other), shareText(s));
    assert.equal(appShareText('abc', other), appShareText('abc', s));
  });

  test('score glyphs: emoji squares from points only (no block elements)', () => {
    assert.equal(scoreGlyphs(100), '🟩🟩🟩🟩🟩');
    assert.equal(scoreGlyphs(61), '🟩🟩🟩🟩⬛');
    assert.equal(scoreGlyphs(8), '🟩⬛⬛⬛⬛');
    assert.equal(scoreGlyphs(0), '⬛⬛⬛⬛⬛');
    assert.ok(!/[▀-▟■-◿]/.test(shareText(s)));
  });

  test('dead-on guess and centre opinion', () => {
    const t = shareText({ ...s, call: 142, points: 100, take: 100, streak: 0, why: '' });
    assert.ok(t.includes('Hit the crowd dead on (so far)'));
    assert.ok(t.includes('I sit right in the middle'));
    assert.ok(!t.includes('🔥'));
    assert.ok(!t.includes('"'));
  });

  test('after settlement (FINAL / REPLAY) the crowd and guess may appear, as a spoiler', () => {
    const fin = shareText({ ...s, statusLabel: 'FINAL' });
    assert.ok(fin.includes('(final)'));
    assert.ok(fin.includes('>!Crowd 102.2 · my guess 101.0!<'));
    const est = shareText({ ...s, statusLabel: 'FINAL', n: 3 });
    assert.ok(est.includes('>!Crowd estimate 102.2 · my guess 101.0!<'));
    assert.ok(shareText({ ...s, statusLabel: 'REPLAY' }).includes('(practice, not scored)'));
    assert.equal(isSettled('LIVE'), false);
    assert.equal(isSettled('FINAL'), true);
  });

  test('Reddit markdown in free text is escaped; the preview unescapes it', () => {
    const t = shareText({ ...s, why: '*so* good_ >!x!< ~~no~~' });
    assert.ok(t.includes('"\\*so\\* good\\_ \\>!x!\\< \\~\\~no\\~\\~"'), t);
    assert.equal(unescapeMarkdown(escapeMarkdown('a*b_c>d')), 'a*b_c>d');
  });

  test('app fallback: structured text only, same no-leak rule', () => {
    assert.equal(
      appShareText('abc', s),
      'u/abc played HIVEMIND FM #12 📻 🟩🟩🟩🟩🟩 84 pts · missed the crowd by 1.2 MHz (so far) · 🔥 4'
    );
    assert.ok(!appShareText('abc', s).includes('sidekick'));
    assert.ok(appShareText('abc', { ...s, statusLabel: 'FINAL' }).endsWith('>!Crowd 102.2 · my guess 101.0!<'));
  });
});
