import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InitResponse, PlayResult } from '../../shared/api.ts';
import { isFirstPlay, showStepHint } from './onboarding.ts';

const user = { name: 'a', streak: 0, maxStreak: 0, streakLost: false, played: 0, avg: null, best: null, hits80: 0, onboarded: false, subscribed: false };

const played: PlayResult = {
  type: 'play', day: 3, mode: 'onair', take: 100, call: 100, t: 100, points: 100, band: 'LOCKED ON', bars: 5,
  status: 'live', submitPoints: 100, finalPoints: null, offMhz: 0, formula: '100 − 20 × 0.0 = 100', n: 1,
  houseWeight: 0.9, hist: [], pins: [100], percentile: null, streak: 1, alreadyPlayed: true, counted: true,
  shared: false, closesAt: 0,
};

const init = (over: Partial<InitResponse> = {}): InitResponse => ({
  type: 'init',
  postId: 't3_x',
  username: 'a',
  subredditName: 'HivemindFM',
  currentDay: 3,
  day: 3,
  mode: 'onair',
  status: 'live',
  broadcast: null,
  listeners: 0,
  closesAt: null,
  user,
  play: null,
  yesterday: null,
  ...over,
});

describe('isFirstPlay (§6.2)', () => {
  test('fresh logged-in listener who never played → tutorial', () => {
    assert.equal(isFirstPlay(init(), null), true);
    assert.equal(isFirstPlay(init({ mode: 'replay' }), null), true);
  });
  test('server flag, local flag, already played, logged out → no tutorial', () => {
    assert.equal(isFirstPlay(init({ user: { ...user, onboarded: true } }), null), false);
    assert.equal(isFirstPlay(init(), '1'), false);
    assert.equal(isFirstPlay(init({ play: played }), null), false);
    assert.equal(isFirstPlay(init({ mode: 'loggedOut', user: null }), null), false);
    assert.equal(isFirstPlay(init({ mode: 'notBroadcast' }), null), false);
  });
});

describe('showStepHint', () => {
  const base = { tutorial: true, step: 'take' as const, moved: false, dismissed: false };
  test('only before the first drag of the step, only in the tutorial', () => {
    assert.equal(showStepHint(base), true);
    assert.equal(showStepHint({ ...base, step: 'call' }), true);
    assert.equal(showStepHint({ ...base, moved: true }), false);
    assert.equal(showStepHint({ ...base, dismissed: true }), false);
    assert.equal(showStepHint({ ...base, tutorial: false }), false);
    assert.equal(showStepHint({ ...base, step: 'other' }), false);
  });
});
