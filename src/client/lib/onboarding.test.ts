import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { InitResponse, PlayResult } from '../../shared/api.ts';
import { isFirstPlay, showHand } from './onboarding.ts';

const user = { name: 'a', streak: 0, maxStreak: 0, streakLost: false, played: 0, avg: null, best: null, hits80: 0, onboarded: false, subscribed: false };

const played: PlayResult = {
  type: 'play', day: 3, no: 3, mode: 'onair', take: 100, call: 100, t: 100, points: 100, band: 'LOCKED ON', bars: 5,
  status: 'live', submitPoints: 100, finalPoints: null, range: null, offMhz: 0, formula: '100 × e^(−0.0²/8) = 100', n: 1,
  houseWeight: 0.9, hist: [], guesses: null, pins: [100], percentile: null, side: null, streak: 1, alreadyPlayed: true, counted: true,
  shared: false, closesAt: 0,
};

const init = (over: Partial<InitResponse> = {}): InitResponse => ({
  type: 'init',
  postId: 't3_x',
  username: 'a',
  subredditName: 'HivemindFM',
  currentDay: 3,
  day: 3,
  no: 3,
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

describe('isFirstPlay (§6.2, server flag is authoritative)', () => {
  test('fresh logged-in listener who never played → tutorial', () => {
    assert.equal(isFirstPlay(init()), true);
    assert.equal(isFirstPlay(init({ mode: 'replay' })), true);
  });
  test('server flag, already played, logged out → no tutorial', () => {
    assert.equal(isFirstPlay(init({ user: { ...user, onboarded: true } })), false);
    assert.equal(isFirstPlay(init({ play: played })), false);
    assert.equal(isFirstPlay(init({ mode: 'loggedOut', user: null })), false);
    assert.equal(isFirstPlay(init({ mode: 'notBroadcast' })), false);
  });
  test('after the dev reset (onboarded cleared, played before) → tutorial again', () => {
    assert.equal(isFirstPlay(init({ user: { ...user, played: 3, onboarded: false } })), true);
  });
});

describe('showHand (M2-C)', () => {
  test('step 2: everyone until the red needle moves; step 1: tutorial only', () => {
    assert.equal(showHand({ tutorial: false, step: 'call', moved: false }), true);
    assert.equal(showHand({ tutorial: false, step: 'call', moved: true }), false);
    assert.equal(showHand({ tutorial: true, step: 'take', moved: false }), true);
    assert.equal(showHand({ tutorial: false, step: 'take', moved: false }), false);
    assert.equal(showHand({ tutorial: true, step: 'other', moved: false }), false);
  });
});
