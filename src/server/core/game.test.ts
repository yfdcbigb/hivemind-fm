import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, type Harness } from '../test/harness.ts';
import { closeDay, ensureDay } from './days.ts';
import {
  buildPlayResult,
  devResetPlay,
  getInit,
  getLogbook,
  getSignal,
  parseSubmitBody,
  sharePlay,
  submitPlay,
  subscribeUser,
  userSummary,
} from './game.ts';
import { KEYS, parseFinals, parseUserHash, readDay, readPlay, readUser } from './store.ts';
import { blendMedian, formatFm, histFromTakes, priorFromLean } from '../../shared/scoring.ts';

const alice = { userId: 't2_alice', username: 'alice' };
const bob = { userId: 't2_bob', username: 'bob' };
const anon = { userId: undefined, username: undefined };

const setupDay = async (h: Harness, day: number) => {
  await ensureDay(h, day);
  const rec = await readDay(h.redis, day);
  assert.ok(rec?.postId);
  return rec.postId;
};

const DEV_SUB = 'hivemind_fm_dev';

/** Dev reset as a moderator of the dev subreddit (C1: moderators only). */
const devReset = (h: Harness, v: { userId: string | undefined; username: string | undefined }, postId: string) => {
  if (v.username) h.io.moderators.add(v.username);
  return devResetPlay(h, { ...v, subredditName: DEV_SUB }, postId);
};

const okValue = <T>(r: { ok: true; value: T } | { ok: false; message: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.message}`);
  return r.value;
};

describe('parseSubmitBody (validation + clamping)', () => {
  test('integers pass through, others are rounded and clamped', () => {
    assert.deepEqual(parseSubmitBody({ take: 134, call: 130 }), { take: 134, call: 130 });
    assert.deepEqual(parseSubmitBody({ take: 250, call: -3 }), { take: 200, call: 0 });
    assert.deepEqual(parseSubmitBody({ take: 133.6, call: 0.4 }), { take: 134, call: 0 });
  });

  test('missing / non-numeric / NaN bodies are rejected', () => {
    assert.equal(parseSubmitBody(null), null);
    assert.equal(parseSubmitBody({ take: '134', call: 130 }), null);
    assert.equal(parseSubmitBody({ take: 134 }), null);
    assert.equal(parseSubmitBody({ take: Number.NaN, call: 1 }), null);
    assert.equal(parseSubmitBody({ take: Infinity, call: 1 }), null);
  });
});

describe('POST /api/submit', () => {
  test('401 logged out, 400 bad body, 404 not a broadcast post', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const r401 = await submitPlay(h, anon, postId, { take: 1, call: 1 });
    assert.ok(!r401.ok && r401.code === 401);
    const r400 = await submitPlay(h, alice, postId, { take: 'x' });
    assert.ok(!r400.ok && r400.code === 400);
    const r404 = await submitPlay(h, alice, 't3_other', { take: 1, call: 1 });
    assert.ok(!r404.ok && r404.code === 404);
  });

  test('P1-12: the play counts for the streak at once, even on internal day 0 (#1)', async () => {
    const h = harness(0);
    const postId = await setupDay(h, 0);
    const p = okValue(await submitPlay(h, alice, postId, { take: 134, call: 120 }));
    assert.equal(p.no, 1);
    assert.equal(p.streak, 1);
    const init = await getInit(h, alice, postId);
    assert.equal(init.no, 1);
    assert.equal(init.user?.streak, 1);
    assert.equal(init.user?.maxStreak, 1);
  });

  test('first listener: T blends house + you, pins shown, no percentile', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const p = okValue(await submitPlay(h, alice, postId, { take: 134, call: 120 }));
    assert.equal(p.mode, 'onair');
    assert.equal(p.status, 'live');
    assert.equal(p.n, 1);
    assert.equal(p.houseWeight, Math.round((10 / 11) * 10_000) / 10_000);
    assert.deepEqual(p.pins, [134]);
    assert.equal(p.percentile, null);
    assert.equal(p.hist.length, 20);
    assert.equal(p.hist[13]?.real, 1);
    assert.equal(p.streak, 1);
    assert.equal(p.alreadyPlayed, false);
    assert.equal(p.counted, true);
    assert.equal(p.submitPoints, p.points);
    assert.equal(p.closesAt, Date.UTC(2026, 11, 10));
    // Stored play + counters.
    const stored = await readPlay(h.redis, 3, alice.userId);
    assert.equal(stored?.live, p.points);
    assert.equal(await h.redis.hGet(KEYS.takes(3), '134'), '1');
    assert.equal(await h.redis.get(KEYS.n(3)), '1');
    const user = await readUser(h.redis, alice.userId);
    assert.equal(user.name, 'alice');
    assert.equal(user.played, 1);
  });

  test('one play per user per day: retry returns the stored result, counts once', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const first = okValue(await submitPlay(h, alice, postId, { take: 150, call: 140 }));
    const second = okValue(await submitPlay(h, alice, postId, { take: 10, call: 10 }));
    assert.equal(second.alreadyPlayed, true);
    assert.equal(second.take, 150);
    assert.equal(second.call, 140);
    assert.equal(second.points, first.points);
    assert.equal(await h.redis.get(KEYS.n(3)), '1');
    assert.equal(await h.redis.hGet(KEYS.takes(3), '10'), undefined);
    assert.equal((await readUser(h.redis, alice.userId)).played, 1);
  });

  test('double-tap (parallel submits) → one histogram increment', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const [a, b] = await Promise.all([
      submitPlay(h, alice, postId, { take: 150, call: 140 }),
      submitPlay(h, alice, postId, { take: 150, call: 140 }),
    ]);
    assert.ok(a.ok && b.ok);
    assert.equal(await h.redis.get(KEYS.n(3)), '1');
  });

  test('live score moves with the crowd; percentile unlocks at 5', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 180, call: 150 }));
    for (let i = 0; i < 4; i++) {
      okValue(
        await submitPlay(h, { userId: `t2_u${i}`, username: `u${i}` }, postId, {
          take: 100 + i * 10,
          call: 100,
        })
      );
    }
    const s = okValue(await getSignal(h, alice, postId));
    assert.equal(s.n, 5);
    assert.equal(s.percentile, 1); // highest take of 5
    assert.equal(s.alreadyPlayed, true);
  });

  test('streak across days: #3, #4, #5 → 3; skip #6, play #7 → 1, best 3', async () => {
    const h = harness(3);
    for (const d of [3, 4, 5, 7]) {
      h.at(d, 10);
      const postId = await setupDay(h, d);
      const p = okValue(await submitPlay(h, alice, postId, { take: 100, call: 100 }));
      if (d === 5) assert.equal(p.streak, 3);
      if (d === 7) assert.equal(p.streak, 1);
    }
    const u = await readUser(h.redis, alice.userId);
    assert.equal(u.maxStreak, 3);
    assert.equal(u.lastDay, 7);
    assert.equal(u.played, 4);
  });

  test("replay: #7's post at 00:01 on day #8 → closes #7, scored vs T_final, not counted", async () => {
    const h = harness(7, 20);
    const postId = await setupDay(h, 7);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    h.at(8, 0, 1);
    const p = okValue(await submitPlay(h, alice, postId, { take: 150, call: 125 }));
    assert.equal(p.mode, 'replay');
    assert.equal(p.status, 'final');
    assert.equal(p.counted, false);
    const rec = await readDay(h.redis, 7);
    assert.equal(rec?.status, 'closed');
    assert.equal(p.t, rec?.tFinal);
    assert.equal(p.finalPoints, p.points);
    assert.equal(await h.redis.get(KEYS.n(7)), '1');
    assert.equal(await h.redis.hGet(KEYS.takes(7), '150'), undefined);
    const u = await readUser(h.redis, alice.userId);
    assert.equal(u.streak, 0);
    assert.equal(u.played, 0);
  });

  test('future broadcast → 409', async () => {
    const h = harness(5);
    const postId = await setupDay(h, 5);
    h.at(4);
    const r = await submitPlay(h, alice, postId, { take: 1, call: 1 });
    assert.ok(!r.ok && r.code === 409);
  });
});

describe('GET /api/init', () => {
  test('not a broadcast post → notBroadcast (username still filled in)', async () => {
    const h = harness(3);
    const init = await getInit(h, alice, 't3_whatever');
    assert.equal(init.mode, 'notBroadcast');
    assert.equal(init.username, 'alice');
    assert.equal(init.day, null);
  });

  test('no distribution or T before playing; play included afterwards', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    const before = await getInit(h, alice, postId);
    assert.equal(before.mode, 'onair');
    assert.equal(before.play, null);
    assert.equal(before.listeners, 1);
    assert.equal(before.broadcast?.subject, 'Pineapple on pizza');
    assert.equal(before.closesAt, Date.UTC(2026, 11, 10));
    assert.equal(before.user?.played, 0);
    assert.ok(!JSON.stringify(before).includes('"hist"'));

    okValue(await submitPlay(h, alice, postId, { take: 140, call: 130 }));
    const after = await getInit(h, alice, postId);
    assert.equal(after.play?.alreadyPlayed, true);
    assert.equal(after.play?.n, 2);
    assert.equal(after.user?.streak, 1);
    // Stats fall back to today's live score while the day is open.
    assert.equal(after.user?.avg, after.play?.points);
  });

  test('logged out → loggedOut mode, no user', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const init = await getInit(h, anon, postId);
    assert.equal(init.mode, 'loggedOut');
    assert.equal(init.username, 'anonymous');
    assert.equal(init.user, null);
  });

  test('yesterday line shows the final crowd and your final score', async () => {
    const h = harness(2);
    const post2 = await setupDay(h, 2);
    okValue(await submitPlay(h, alice, post2, { take: 110, call: 104 }));
    h.at(3, 0, 5);
    await closeDay(h, 2);
    const post3 = await setupDay(h, 3);
    const init = await getInit(h, alice, post3);
    const rec2 = await readDay(h.redis, 2);
    assert.equal(init.yesterday?.day, 2);
    assert.equal(init.yesterday?.subject, 'Reclining your seat on a plane');
    assert.equal(init.yesterday?.tFinal, rec2?.tFinal);
    assert.equal(init.yesterday?.n, 1);
    assert.equal(typeof init.yesterday?.yourFinal, 'number');
    assert.equal(init.user?.streak, 1); // played yesterday, not yet today
    assert.equal(init.user?.avg, init.yesterday?.yourFinal);
  });
});

describe('POST /api/share', () => {
  test('runAs USER reply under the pinned comment, then 409', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    const s = okValue(await sharePlay(h, alice, postId, { why: '  ham needs a friend\n' }));
    assert.equal(s.mode, 'user');
    assert.equal(s.userError, null);
    const call = h.io.calls.find((c) => c.kind === 'user');
    assert.ok(call?.kind === 'user');
    assert.equal(call.parentId, (await readDay(h.redis, 3))?.commentId);
    assert.ok(call.text.startsWith('HIVEMIND FM #1 📻 '), call.text);
    assert.ok(call.text.includes('Pineapple on pizza · '), call.text);
    assert.ok(call.text.includes('"ham needs a friend"'));
    assert.ok(call.text.includes('(so far)'));
    // P0-4: before settlement no crowd value, no guess, no spoiler block.
    const live = okValue(await getSignal(h, alice, postId));
    assert.ok(!call.text.includes('>!'), call.text);
    assert.ok(!call.text.includes(formatFm(live.t)), call.text);
    assert.ok(!call.text.includes('101.0'), call.text);
    assert.equal(s.text, call.text);
    assert.equal((await readPlay(h.redis, 3, alice.userId))?.shared, true);
    const again = await sharePlay(h, alice, postId, {});
    assert.ok(!again.ok && again.code === 409);
    const signal = okValue(await getSignal(h, alice, postId));
    assert.equal(signal.shared, true);
  });

  test('USER fails → app account posts structured text only', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    h.io.failUser = true;
    const s = okValue(await sharePlay(h, alice, postId, { why: 'secret why' }));
    assert.equal(s.mode, 'app');
    assert.equal(s.userError, 'USER scope not granted');
    assert.ok(s.text.startsWith('u/alice played HIVEMIND FM #1 📻 '), s.text);
    assert.ok(!s.text.includes('secret'));
    assert.ok(!s.text.includes('>!'), s.text);
    assert.ok(!s.text.includes('101.0'), s.text);
    assert.match(s.text, /(missed the crowd by \d+\.\d MHz|hit the crowd dead on) \(so far\)/);
  });

  test('after settlement the FINAL share may show the crowd value (as a spoiler)', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    h.at(4, 0, 1);
    const closed = await closeDay(h, 3);
    assert.ok(closed.status === 'closed');
    const s = okValue(await sharePlay(h, alice, postId, {}));
    assert.ok(s.text.includes('(final)'), s.text);
    assert.ok(s.text.includes(`>!Crowd estimate ${formatFm(closed.tFinal)} · my guess 101.0!<`), s.text);
  });

  test('both fail → 502 and the play stays unshared', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    h.io.failUser = true;
    h.io.failApp = true;
    const r = await sharePlay(h, alice, postId, {});
    assert.ok(!r.ok && r.code === 502);
    assert.equal((await readPlay(h.redis, 3, alice.userId))?.shared, false);
  });

  test('URL in why → 400; no play → 404; logged out → 401', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const r404 = await sharePlay(h, alice, postId, {});
    assert.ok(!r404.ok && r404.code === 404);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    const r400 = await sharePlay(h, alice, postId, { why: 'see https://x.com' });
    assert.ok(!r400.ok && r400.code === 400);
    const r401 = await sharePlay(h, anon, postId, {});
    assert.ok(!r401.ok && r401.code === 401);
  });
});

describe('GET /api/logbook', () => {
  test('last broadcasts newest first + yesterday top tuners', async () => {
    const h = harness(1);
    for (const d of [1, 2, 3]) {
      h.at(d, 9);
      const postId = await setupDay(h, d);
      okValue(await submitPlay(h, alice, postId, { take: 100, call: 100 }));
      okValue(await submitPlay(h, bob, postId, { take: 140, call: 60 }));
      h.at(d + 1, 0, 1);
      await closeDay(h, d);
    }
    h.at(4, 8);
    const lb = await getLogbook(h, alice);
    assert.deepEqual(
      lb.entries.map((e) => e.day),
      [3, 2, 1]
    );
    assert.equal(lb.entries[0]?.status, 'closed');
    assert.equal(lb.entries[0]?.n, 2);
    assert.equal(typeof lb.entries[0]?.yourFinal, 'number');
    assert.equal(lb.topTuners.length, 2);
    assert.equal(lb.topTuners[0]?.rank, 1);
    assert.ok((lb.topTuners[0]?.points ?? 0) >= (lb.topTuners[1]?.points ?? 0));
    assert.equal(lb.topTuners[0]?.name, 'alice');
  });

  test('rows carry your take and call (§6.7); null when you did not play', async () => {
    const h = harness(1);
    h.at(1, 9);
    const p1 = await setupDay(h, 1);
    okValue(await submitPlay(h, alice, p1, { take: 134, call: 120 }));
    h.at(2, 9);
    await setupDay(h, 2);
    h.at(3, 8);
    const lb = await getLogbook(h, alice);
    const d1 = lb.entries.find((e) => e.day === 1);
    const d2 = lb.entries.find((e) => e.day === 2);
    assert.equal(d1?.yourTake, 134);
    assert.equal(d1?.yourCall, 120);
    assert.equal(d1?.yourReplay, false);
    assert.equal(d2?.yourTake, null);
    assert.equal(d2?.yourCall, null);
    const anonLb = await getLogbook(h, anon);
    assert.equal(anonLb.entries.find((e) => e.day === 1)?.yourTake, null);
  });
});

describe('onboarding flag (§6.2)', () => {
  test('finishing a play marks the player onboarded; init reads it', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    assert.equal((await getInit(h, bob, postId)).user?.onboarded, false);
    okValue(await submitPlay(h, bob, postId, { take: 100, call: 100 }));
    assert.equal((await readUser(h.redis, 't2_bob')).onboarded, true);
    assert.equal((await getInit(h, bob, postId)).user?.onboarded, true);
  });
});

describe('POST /api/subscribe (§6.5)', () => {
  const carol = { userId: 't2_carol', username: 'carol', subredditName: 'hivemind_fm_dev' };

  test('subscribes as the user, remembers it, echoes the current subreddit', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const r = okValue(await subscribeUser(h, carol));
    assert.deepEqual(r, { type: 'subscribe', ok: true, subredditName: 'hivemind_fm_dev', error: null });
    assert.equal(h.io.count('subscribe'), 1);
    const init = await getInit(h, carol, postId);
    assert.equal(init.user?.subscribed, true);
    assert.equal(init.subredditName, 'hivemind_fm_dev');
  });

  test('API failure → ok:false with the error (client falls back to VISIT)', async () => {
    const h = harness(3);
    h.io.failSubscribe = true;
    const r = okValue(await subscribeUser(h, carol));
    assert.equal(r.ok, false);
    assert.match(r.error ?? '', /SUBSCRIBE_TO_SUBREDDIT/);
    assert.equal((await readUser(h.redis, 't2_carol')).subscribed, false);
  });

  test('401 when logged out', async () => {
    const h = harness(3);
    const r = await subscribeUser(h, anon);
    assert.ok(!r.ok && r.code === 401);
  });
});

describe('pure builders', () => {
  test('userSummary: final stats + live fallback for the open day', () => {
    const u = parseUserHash({
      name: 'abc',
      streak: '4',
      maxStreak: '9',
      lastDay: '3',
      played: '9',
      totalFinal: '568',
      scored: '8',
      best: '92',
      hits80: '3',
    });
    const s = userSummary(u, 4, 71);
    assert.equal(s.played, 9);
    assert.equal(s.avg, Math.round((568 + 71) / 9));
    assert.equal(s.best, 92);
    assert.equal(s.hits80, 3);
    assert.equal(s.streak, 4);
    assert.equal(userSummary(u, 5, null).streak, 0);
    assert.equal(userSummary(u, 5, null).streakLost, true);
    assert.equal(userSummary(parseUserHash({}), 1, null).avg, null);
  });

  test('buildPlayResult: closed day uses T_final, not the live blend', () => {
    const r = buildPlayResult({
      day: 2,
      no: 2,
      record: { take: 120, call: 130, live: 50, final: 61, at: 0, mode: 'onair', shared: false },
      hist: histFromTakes([120, 160, 170]),
      calls: histFromTakes([130, 140, 150]),
      prior: priorFromLean(50, 20),
      closed: true,
      tFinal: 150,
      streak: 2,
      alreadyPlayed: true,
    });
    assert.equal(r.t, 150);
    assert.equal(r.points, 61);
    assert.equal(r.status, 'final');
    assert.equal(r.finalPoints, 61);
    assert.equal(r.submitPoints, 50);
    assert.equal(r.formula, '100 × e^(−2.0²/8) = 61');
    assert.equal(r.band, 'SOME STATIC');
    assert.equal(r.bars, 4);
    // V3-B #2: a final score has no range.
    assert.equal(r.range, null);
  });

  test('buildPlayResult: live on-air play carries a likely range around its score (V3-B #2)', () => {
    const base = {
      day: 2,
      no: 2,
      hist: histFromTakes([120, 160, 170]),
      calls: histFromTakes([130, 140, 150]),
      prior: priorFromLean(50, 20),
      closed: false,
      tFinal: null,
      streak: 1,
      alreadyPlayed: false,
    };
    const r = buildPlayResult({
      ...base,
      record: { take: 120, call: 130, live: null, final: null, at: 0, mode: 'onair', shared: false },
    });
    assert.equal(r.status, 'live');
    assert.ok(r.range);
    assert.ok(r.range.lo <= r.points && r.points <= r.range.hi);
    assert.ok(r.range.lo < r.range.hi);
    assert.ok(r.range.driftMhz >= 0.2);
    const rp = buildPlayResult({
      ...base,
      record: { take: 120, call: 130, live: null, final: null, at: 0, mode: 'replay', shared: false },
    });
    assert.equal(rp.range, null);
  });
});

describe('server logs (M2-C observability)', () => {
  const capture = (h: Harness): string[] => {
    const lines: string[] = [];
    h.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    };
    return lines;
  };

  test('submit ok, share ok (user + app fallback with the USER error), no personal text', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const lines = capture(h);
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    assert.ok(lines.includes('[hfm] submit ok day=3 n=1 mode=onair'), lines.join('\n'));
    const s = okValue(await sharePlay(h, alice, postId, { why: 'my secret reason' }));
    assert.ok(lines.includes(`[hfm] share ok mode=user comment=${s.commentId}`), lines.join('\n'));

    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    h.io.failUser = true;
    const b = okValue(await sharePlay(h, bob, postId, { why: 'bob secret' }));
    assert.ok(
      lines.includes(`[hfm] share ok mode=app comment=${b.commentId} userError="USER scope not granted"`),
      lines.join('\n')
    );
    const all = lines.join('\n');
    assert.ok(!all.includes('secret'));
    assert.ok(!all.includes('alice') && !all.includes('bob'));
  });

  test('subscribe ok | fallback <reason>', async () => {
    const h = harness(3);
    const lines = capture(h);
    okValue(await subscribeUser(h, alice));
    h.io.failSubscribe = true;
    okValue(await subscribeUser(h, bob));
    assert.deepEqual(lines, [
      '[hfm] subscribe ok',
      '[hfm] subscribe fallback "SUBSCRIBE_TO_SUBREDDIT not granted"',
    ]);
  });
});

describe('DEV ONLY: devResetPlay (devvit.dev.json only, moderators only)', () => {
  test('C1: refused unless the invoking user moderates the subreddit', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, alice, postId, { take: 150, call: 140 }));
    assert.deepEqual(await devResetPlay(h, { ...alice, subredditName: DEV_SUB }, postId), {
      status: 'notModerator',
    });
    assert.deepEqual(await devResetPlay(h, { ...alice, subredditName: undefined }, postId), {
      status: 'notModerator',
    });
    h.io.moderators.add('bob');
    assert.deepEqual(await devResetPlay(h, { ...alice, subredditName: DEV_SUB }, postId), {
      status: 'notModerator',
    });
    // the play is untouched
    assert.ok(await readPlay(h.redis, 3, 't2_alice'));
    assert.equal((await devReset(h, alice, postId)).status, 'reset');
  });

  test('removes the play and the vote from the aggregates; the replay counts again', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    const before = okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    assert.equal(before.n, 2);
    assert.equal(h.redis.hashes.get(KEYS.takes(3))?.get('134'), '1');

    const r = await devReset(h, alice, postId);
    assert.deepEqual(r, { status: 'reset', day: 3, n: 1, wasOnAir: true });
    assert.equal(await readPlay(h.redis, 3, alice.userId), null);
    assert.equal(h.redis.hashes.get(KEYS.takes(3))?.has('134'), false);
    assert.equal(h.redis.hashes.get(KEYS.takes(3))?.get('120'), '1');
    const u = await readUser(h.redis, alice.userId);
    assert.equal(u.played, 0);
    assert.equal(u.onboarded, false);
    assert.equal(u.streak, 1);

    const init = await getInit(h, alice, postId);
    assert.equal(init.play, null);
    assert.equal(init.listeners, 1);
    assert.equal(init.user?.onboarded, false);

    // The histogram / T now only contain bob's vote …
    const sig = okValue(await getSignal(h, bob, postId));
    assert.equal(sig.n, 1);
    assert.equal(sig.hist.reduce((a, b) => a + b.real, 0), 1);

    // … and alice can play again; she is counted exactly once.
    const again = okValue(await submitPlay(h, alice, postId, { take: 60, call: 80 }));
    assert.equal(again.alreadyPlayed, false);
    assert.equal(again.n, 2);
    assert.equal(again.streak, 1);
    assert.equal((await readUser(h.redis, alice.userId)).played, 1);
    assert.equal(h.redis.hashes.get(KEYS.takes(3))?.get('60'), '1');
  });

  test('shared votes on the same take only lose one count', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 134, call: 120 }));
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    await devReset(h, alice, postId);
    assert.equal(h.redis.hashes.get(KEYS.takes(3))?.get('134'), '1');
    assert.equal(await h.redis.get(KEYS.n(3)), '1');
  });

  test('no play / not a broadcast / logged out / closed on-air day are refused', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    assert.deepEqual(await devReset(h, alice, postId), { status: 'none', day: 3 });
    assert.deepEqual(await devReset(h, alice, 't3_nope'), { status: 'notBroadcast' });
    assert.deepEqual(await devReset(h, anon, postId), { status: 'loggedOut' });
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 130 }));
    await closeDay(h, 3, { force: true });
    assert.deepEqual(await devReset(h, alice, postId), { status: 'closed', day: 3 });
    assert.ok(await readPlay(h.redis, 3, alice.userId));
  });

  test('a replay (not counted) is removed without touching the aggregates', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    await closeDay(h, 3, { force: true });
    const rp = okValue(await submitPlay(h, alice, postId, { take: 150, call: 150 }));
    assert.equal(rp.mode, 'replay');
    const r = await devReset(h, alice, postId);
    assert.deepEqual(r, { status: 'reset', day: 3, n: 1, wasOnAir: false });
    assert.equal(await readPlay(h.redis, 3, alice.userId), null);
    assert.equal(await h.redis.get(KEYS.n(3)), '1');
  });
});

describe('V3-B stage 2: guesses layer, final standing', () => {
  const players = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ userId: `t2_p${i}`, username: `p${i}` }));

  test('#9 on-air guesses go into hfm:calls; the layer shows from 5 recorded guesses', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    const ps = players(5);
    const calls = [120, 125, 130, 130, 190];
    for (let i = 0; i < 4; i++) {
      const p = okValue(await submitPlay(h, ps[i] ?? alice, postId, { take: 100 + i, call: calls[i] ?? 0 }));
      assert.equal(p.guesses, null, `hidden at ${i + 1} players`);
    }
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.get('130'), '2');
    const fifth = okValue(await submitPlay(h, ps[4] ?? alice, postId, { take: 150, call: 190 }));
    assert.ok(fifth.guesses);
    assert.equal(fifth.guesses.length, 20);
    assert.equal(fifth.guesses[12], 2); // 100.0 + 100.5 → bin 12 (100–101 MHz)
    assert.equal(fifth.guesses[13], 2); // 101.0 ×2
    assert.equal(fifth.guesses[19], 1); // 107.0
    assert.equal(fifth.guesses.reduce((a, b) => a + b, 0), 5);
    // Guesses never enter T: T is the blend of the takes alone (Pineapple prior 56% / 26%).
    assert.equal(fifth.t, blendMedian(histFromTakes([100, 101, 102, 103, 150]), priorFromLean(56, 26)));
  });

  test('#9 replays do not add guesses', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 120 }));
    h.at(4, 0, 1);
    await closeDay(h, 3);
    const rp = okValue(await submitPlay(h, alice, postId, { take: 60, call: 60 }));
    assert.equal(rp.mode, 'replay');
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.has('60'), false);
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.get('120'), '1');
  });

  test('#9 dev reset removes the guess too (field deleted at 0)', async () => {
    const h = harness(3);
    const postId = await setupDay(h, 3);
    okValue(await submitPlay(h, bob, postId, { take: 120, call: 140 }));
    okValue(await submitPlay(h, alice, postId, { take: 134, call: 140 }));
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.get('140'), '2');
    await devReset(h, alice, postId);
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.get('140'), '1');
    await devReset(h, bob, postId);
    assert.equal(h.redis.hashes.get(KEYS.calls(3))?.has('140'), false);
  });

  test('#8 closeDay stores final counts; init gives yesterday standing (on-air only)', async () => {
    const h = harness(2);
    const post2 = await setupDay(h, 2);
    const ps = players(5);
    // Everyone takes 110 so T is fixed by the takes; calls spread the scores.
    const calls = [110, 112, 120, 140, 180];
    for (let i = 0; i < 5; i++) {
      okValue(await submitPlay(h, ps[i] ?? alice, post2, { take: 110, call: calls[i] ?? 0 }));
    }
    h.at(3, 0, 5);
    await closeDay(h, 2);
    const rec2 = await readDay(h.redis, 2);
    assert.ok(rec2?.finals);
    assert.equal(Object.values(rec2.finals).reduce((a, b) => a + b, 0), 5);

    const post3 = await setupDay(h, 3);
    const p2 = ps[2] ?? alice;
    const init = await getInit(h, p2, post3);
    assert.ok(init.yesterday?.yourRank);
    assert.equal(init.yesterday.yourRank.of, 5);
    assert.equal(init.yesterday.yourRank.rank, 3);
    assert.equal(init.yesterday.yourRank.topPct, 60);
    const best = await getInit(h, ps[0] ?? alice, post3);
    assert.deepEqual(best.yesterday?.yourRank, { rank: 1, of: 5, topPct: 20 });
    // Didn't play yesterday → no standing.
    const none = await getInit(h, alice, post3);
    assert.equal(none.yesterday?.yourRank, null);

    // A practice replay of yesterday is never ranked.
    okValue(await submitPlay(h, alice, post2, { take: 110, call: 110 }));
    const after = await getInit(h, alice, post3);
    assert.equal(after.yesterday?.yourRank, null);
  });

  test('#8 a resumed closeDay still counts plays finalized by an earlier partial run', async () => {
    const h = harness(2);
    const post2 = await setupDay(h, 2);
    okValue(await submitPlay(h, alice, post2, { take: 110, call: 110 }));
    okValue(await submitPlay(h, bob, post2, { take: 110, call: 130 }));
    // Simulate a crash after alice was rescored: her final is written, the day is still live.
    const a = await readPlay(h.redis, 2, alice.userId);
    assert.ok(a);
    await h.redis.hSet(KEYS.plays(2), { [alice.userId]: JSON.stringify({ ...a, final: 100 }) });
    h.at(3, 0, 5);
    await closeDay(h, 2);
    const rec2 = await readDay(h.redis, 2);
    assert.equal(Object.values(rec2?.finals ?? {}).reduce((x, y) => x + y, 0), 2);
  });
});

describe('parseFinals (V3-B #8 day field)', () => {
  test('keeps 0..100 → positive integer counts, rejects junk', () => {
    assert.deepEqual(parseFinals('{"84":3,"61":1}'), { '84': 3, '61': 1 });
    assert.deepEqual(parseFinals('{"101":1,"-1":2,"50":0,"40":1.5,"x":1,"30":"2","20":2}'), { '20': 2 });
    assert.equal(parseFinals(undefined), null);
    assert.equal(parseFinals('nope'), null);
    assert.equal(parseFinals('[1,2]'), null);
  });
});
