import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MUTED,
  HAPTICS,
  bandSting,
  createThrottle,
  detentsCrossed,
  dragFeedback,
  hapticsEnabled,
  parseMuted,
  revealCues,
  scoreTickTimes,
  serializeMuted,
} from './sound.ts';

const timing = { sweepStart: 60, scoreStart: 1000, scoreMs: 600, signalFill: 1600, lampFlip: 1900 };

describe('mute setting (§5.4: localStorage hfm:mute)', () => {
  test('defaults to sound on; round-trips', () => {
    assert.equal(DEFAULT_MUTED, false);
    assert.equal(parseMuted(null), false);
    assert.equal(parseMuted(serializeMuted(true)), true);
    assert.equal(parseMuted(serializeMuted(false)), false);
    assert.equal(parseMuted('true'), true);
    assert.equal(parseMuted('garbage'), false);
  });
});

describe('C1 haptics follow the device, not the sound mute', () => {
  test('on only where vibrate exists and reduced motion is off', () => {
    assert.equal(hapticsEnabled({ canVibrate: true, reducedMotion: false }), true);
    assert.equal(hapticsEnabled({ canVibrate: true, reducedMotion: true }), false);
    assert.equal(hapticsEnabled({ canVibrate: false, reducedMotion: false }), false);
    assert.equal(hapticsEnabled({ canVibrate: false, reducedMotion: true }), false);
  });
});

describe('drag feedback', () => {
  test('detents every 0.5 MHz tick, every whole MHz buzz', () => {
    assert.equal(detentsCrossed(100, 104, 5), 0);
    assert.equal(detentsCrossed(104, 105, 5), 1);
    assert.equal(detentsCrossed(105, 104, 5), 1);
    assert.equal(detentsCrossed(100, 130, 5), 6);
    assert.deepEqual(dragFeedback(104, 105), { tick: true, haptic: false });
    assert.deepEqual(dragFeedback(109, 110), { tick: true, haptic: true });
    assert.deepEqual(dragFeedback(101, 102), { tick: false, haptic: false });
  });

  test('throttle: leading edge, at most once per gap', () => {
    const ok = createThrottle(35);
    assert.equal(ok(1000), true);
    assert.equal(ok(1010), false);
    assert.equal(ok(1034), false);
    assert.equal(ok(1035), true);
    assert.equal(ok(1036), false);
  });
});

describe('reveal sounds per score band', () => {
  test('band → sting', () => {
    assert.equal(bandSting('LOCKED ON'), 'chime');
    assert.equal(bandSting('CLEAR SIGNAL'), 'ding');
    assert.equal(bandSting('SOME STATIC'), null);
    assert.equal(bandSting('HEAVY STATIC'), 'fizz');
    assert.equal(bandSting('DEAD AIR'), 'fizz');
  });

  test('score ticks follow the ease-out count-up, one per 10 points', () => {
    const t = scoreTickTimes(76, 1000, 600);
    assert.equal(t.length, 7);
    assert.ok(t.every((x, i) => i === 0 || x > (t[i - 1] ?? 0)), 'increasing');
    assert.ok((t[0] ?? 0) >= 1000 && (t[6] ?? 0) <= 1600);
    assert.equal(scoreTickTimes(100, 1000, 600).at(-1), 1600);
    assert.deepEqual(scoreTickTimes(0, 1000, 600), []);
    assert.deepEqual(scoreTickTimes(9, 1000, 600), []);
  });

  test('LOCKED ON schedule: lock-in, sweep, 10 ticks, chime + buzz, lamp clunk', () => {
    const cues = revealCues({ points: 100, band: 'LOCKED ON', counted: true, animate: true, timing });
    assert.deepEqual(cues[0], { at: 0, kind: 'lockIn', haptic: HAPTICS.lockIn });
    assert.equal(cues.filter((c) => c.kind === 'sweep')[0]?.at, 60);
    assert.equal(cues.filter((c) => c.kind === 'tick').length, 10);
    assert.deepEqual(cues.find((c) => c.kind === 'chime'), { at: 1600, kind: 'chime', haptic: HAPTICS.lockedOn });
    assert.equal(cues.at(-1)?.kind, 'clunk');
  });

  test('DEAD AIR replay: no ticks, fizz, no clunk', () => {
    const cues = revealCues({ points: 0, band: 'DEAD AIR', counted: false, animate: true, timing });
    assert.deepEqual(
      cues.map((c) => c.kind),
      ['lockIn', 'sweep', 'fizz']
    );
  });

  test('reduced motion: just lock-in and the band sting', () => {
    const cues = revealCues({ points: 76, band: 'SOME STATIC', counted: true, animate: false, timing });
    assert.deepEqual(
      cues.map((c) => c.kind),
      ['lockIn']
    );
    const hit = revealCues({ points: 98, band: 'LOCKED ON', counted: true, animate: false, timing });
    assert.deepEqual(
      hit.map((c) => c.kind),
      ['lockIn', 'chime']
    );
  });
});
