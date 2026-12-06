import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Broadcast } from '../../shared/broadcasts.ts';
import { harness } from '../test/harness.ts';
import {
  closeDay,
  ensureDay,
  finalText,
  lbScore,
  pickBroadcast,
  pinnedText,
  queueBroadcast,
  runDailyJobs,
} from './days.ts';
import { submitPlay } from './game.ts';
import { KEYS, readDay, readUser } from './store.ts';

const custom: Broadcast = {
  id: 'q1-test',
  theme: 'queued',
  subject: 'Test topic',
  question: 'Left or right?',
  poleA: 'Left',
  poleB: 'Right',
  priorMean: 50,
  priorSd: 20,
};

describe('ensureDay', () => {
  test('creates post + pinned comment + mappings, then is idempotent', async () => {
    const h = harness(3);
    const r = await ensureDay(h, 3);
    assert.equal(r.status, 'created');
    assert.equal(h.io.count('post'), 1);
    assert.equal(h.io.count('pinned'), 1);
    const post = h.io.calls[0];
    assert.ok(post?.kind === 'post');
    // First broadcast of this install → #1, whatever the internal day index is.
    assert.equal(post.title, '📻 HIVEMIND FM #1 — Pineapple on pizza: Crime or Delicacy?');
    assert.equal(await h.redis.hGet(KEYS.meta, 'firstDay'), '3');

    const rec = await readDay(h.redis, 3);
    assert.equal(rec?.postId, post.id);
    assert.equal(rec?.broadcast.id, 'b003');
    assert.equal(rec?.status, 'live');
    assert.ok(rec?.commentId);
    assert.equal(await h.redis.get(KEYS.post(post.id)), '3');
    assert.equal(await h.redis.hGet(KEYS.used, 'b003'), '3');
    assert.equal(await h.redis.hGet(KEYS.meta, 'lastEnsuredDay'), '3');
    assert.equal(await h.redis.hGet(KEYS.day(3), 'priorMean'), '56');

    const again = await ensureDay(h, 3);
    assert.equal(again.status, 'exists');
    assert.equal(h.io.count('post'), 1);
    // Lock released after the run.
    assert.equal(await h.redis.get(KEYS.lockEnsure(3)), undefined);
  });

  test('concurrent calls create exactly one post', async () => {
    const h = harness(2);
    const results = await Promise.all([ensureDay(h, 2), ensureDay(h, 2), ensureDay(h, 2)]);
    assert.equal(h.io.count('post'), 1);
    assert.equal(results.filter((r) => r.status === 'created').length, 1);
  });

  test('a held lock → busy, nothing posted', async () => {
    const h = harness(2);
    await h.redis.set(KEYS.lockEnsure(2), 'someone-else');
    const r = await ensureDay(h, 2);
    assert.equal(r.status, 'busy');
    assert.equal(h.io.count('post'), 0);
  });

  test('pinned comment failure keeps the post; the next run repairs it', async () => {
    const h = harness(1);
    h.io.failPinned = true;
    const first = await ensureDay(h, 1);
    assert.ok(first.status === 'created');
    assert.equal(first.commentId, null);
    h.io.failPinned = false;
    const second = await ensureDay(h, 1);
    assert.equal(second.status, 'repaired');
    assert.equal(h.io.count('post'), 1);
    assert.equal(h.io.count('pinned'), 1);
    assert.ok((await readDay(h.redis, 1))?.commentId);
  });

  test('pinned text carries yesterday’s FINAL line once closed', async () => {
    const h = harness(1);
    await ensureDay(h, 1);
    h.at(2, 0, 1);
    await runDailyJobs(h);
    const pinned = h.io.calls.filter((c) => c.kind === 'pinned');
    assert.equal(pinned.length, 2);
    const text = pinned[1]?.text ?? '';
    assert.ok(text.startsWith('📻 BROADCAST #2: can you read the room?'));
    // Nobody played yesterday: the settled value is called an estimate, with the real numbers.
    assert.ok(text.includes('Yesterday #1 "Cereal is a soup": the expected crowd landed at'), text);
    assert.ok(text.includes('0 real players, house estimate 100% of weight'), text);
  });

  test('numbering starts at #1 even when the internal day is 0 or negative (P1-13)', async () => {
    const h = harness(0);
    await ensureDay(h, 0);
    h.at(1, 0, 1);
    await runDailyJobs(h);
    h.at(2, 0, 1);
    await runDailyJobs(h);
    const titles = h.io.calls.flatMap((c) => (c.kind === 'post' ? [c.title] : []));
    assert.equal(titles.length, 3);
    assert.ok(titles[0]?.startsWith('📻 HIVEMIND FM #1 — '), titles[0]);
    assert.ok(titles[1]?.startsWith('📻 HIVEMIND FM #2 — '), titles[1]);
    assert.ok(titles[2]?.startsWith('📻 HIVEMIND FM #3 — '), titles[2]);
    assert.equal(await h.redis.hGet(KEYS.meta, 'firstDay'), '0');
    const pinned = h.io.calls.flatMap((c) => (c.kind === 'pinned' ? [c.text] : []));
    assert.ok(pinned[0]?.startsWith('📻 BROADCAST #1:'), pinned[0]);
    assert.ok(pinned[1]?.includes('Yesterday #1 '), pinned[1]);
  });

  test('an install that predates numbering keeps its first post as #1', async () => {
    const h = harness(5);
    // Days 3 and 4 were broadcast before firstDay existed.
    await ensureDay(h, 3);
    await ensureDay(h, 4);
    await h.redis.hDel(KEYS.meta, ['firstDay']);
    await ensureDay(h, 5);
    const titles = h.io.calls.flatMap((c) => (c.kind === 'post' ? [c.title] : []));
    assert.ok(titles[2]?.startsWith('📻 HIVEMIND FM #3 — '), titles[2]);
    assert.equal(await h.redis.hGet(KEYS.meta, 'firstDay'), '3');
  });
});

describe('pickBroadcast (§4.3) with Redis', () => {
  test('queued override from hfm:queue comes first; newest queue entry wins', async () => {
    const h = harness(1);
    await queueBroadcast(h.redis, 5, { ...custom, id: 'old' });
    await queueBroadcast(h.redis, 5, custom);
    const pick = await pickBroadcast(h.redis, 5);
    assert.equal(pick.source, 'queue');
    assert.equal(pick.broadcast.id, 'q1-test');
    assert.equal((await h.redis.zRange(KEYS.queue, 5, 5, { by: 'score' })).length, 1);
    assert.equal((await pickBroadcast(h.redis, 6)).broadcast.id, 'b006');
  });

  test('reserve entries are used once (hfm:used)', async () => {
    const h = harness(22);
    await ensureDay(h, 22);
    await ensureDay(h, 23);
    assert.equal((await readDay(h.redis, 22))?.broadcast.id, 'r001');
    assert.equal((await readDay(h.redis, 23))?.broadcast.id, 'r002');
  });

  test('rerun posts are titled RERUN', async () => {
    const h = harness(60);
    for (const [i, b] of ['b001', 'b002'].entries()) {
      await h.redis.hSet(KEYS.used, { [b]: String(i + 1) });
    }
    for (let i = 1; i <= 15; i++) {
      await h.redis.hSet(KEYS.used, { [`r${String(i).padStart(3, '0')}`]: String(30 + i) });
    }
    for (let d = 3; d <= 21; d++) {
      await h.redis.hSet(KEYS.used, { [`b${String(d).padStart(3, '0')}`]: String(d) });
    }
    await h.redis.hSet(KEYS.meta, { firstDay: '1' });
    await ensureDay(h, 60);
    const post = h.io.calls.find((c) => c.kind === 'post');
    assert.ok(post?.kind === 'post');
    assert.ok(post.title.startsWith('📻 HIVEMIND FM #60 — RERUN · Cereal is a soup'), post.title);
    assert.equal((await readDay(h.redis, 60))?.rerunOfDay, 1);
  });
});

describe('closeDay', () => {
  test('refuses to close today without force; missing day', async () => {
    const h = harness(3);
    await ensureDay(h, 3);
    assert.equal((await closeDay(h, 3)).status, 'notYet');
    assert.equal((await closeDay(h, 9)).status, 'missing');
  });

  test('§3.4: 84 LIVE at n = 30 → 61 FINAL at n = 212 with T_final 103.0', async () => {
    const h = harness(1, 14);
    await queueBroadcast(h.redis, 1, custom); // prior 50% / 20%
    await ensureDay(h, 1);
    const rec = await readDay(h.redis, 1);
    assert.ok(rec?.postId);
    // 29 other listeners at 100.0, 100.2 … 105.8 (all but 103.0 = 150).
    for (let i = 0; i < 30; i++) {
      const p = 120 + 2 * i;
      if (p === 150) continue;
      await h.redis.hIncrBy(KEYS.takes(1), String(p), 1);
      await h.redis.incrBy(KEYS.n(1), 1);
    }
    const viewer = { userId: 't2_me', username: 'me' };
    const r = await submitPlay(h, viewer, rec.postId, { take: 150, call: 130 });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.value.n, 30);
    assert.equal(r.value.t, 142); // 102.2 FM
    assert.equal(r.value.points, 84);
    assert.equal(r.value.status, 'live');
    assert.equal(r.value.formula, '100 × e^(−1.2²/8) = 84');

    // 182 more listeners all at 103.0 → n = 212.
    await h.redis.hIncrBy(KEYS.takes(1), '150', 182);
    await h.redis.incrBy(KEYS.n(1), 182);
    h.at(2, 0, 0);
    const closed = await closeDay(h, 1);
    assert.equal(closed.status, 'closed');
    assert.ok(closed.status === 'closed');
    assert.equal(closed.tFinal, 150); // 103.0 FM
    assert.equal(closed.nFinal, 212);
    assert.equal(closed.rescored, 1);

    const user = await readUser(h.redis, 't2_me');
    assert.equal(user.totalFinal, 61);
    assert.equal(user.scored, 1);
    assert.equal(user.best, 61);
    assert.equal(user.hits80, 0);
    const lb = await h.redis.zRange(KEYS.lb(1), 0, -1, { by: 'rank' });
    assert.deepEqual(lb, [{ member: 't2_me', score: lbScore(61, h.now() - 10 * 3_600_000) }]);

    const final = h.io.calls.find((c) => c.kind === 'app');
    assert.ok(final?.kind === 'app');
    assert.equal(final.parentId, rec.commentId);
    assert.equal(
      final.text,
      '🔒 FINAL: the crowd landed at 103.0 (leans RIGHT), 212 players. Best guess: u/me (61 pts).'
    );
    assert.ok(h.redis.expirations.has(KEYS.plays(1)));
    assert.ok(h.redis.expirations.has(KEYS.lb(1)));

    // Idempotent: a second close doesn't double-count.
    assert.equal((await closeDay(h, 1, { force: true })).status, 'already');
    assert.equal((await readUser(h.redis, 't2_me')).totalFinal, 61);
    assert.equal(h.io.count('app'), 1);
  });

  test('force-close today (mod menu) turns later plays into replays', async () => {
    const h = harness(4);
    await ensureDay(h, 4);
    const rec = await readDay(h.redis, 4);
    assert.ok(rec?.postId);
    const c = await closeDay(h, 4, { force: true });
    assert.equal(c.status, 'closed');
    const r = await submitPlay(h, { userId: 't2_x', username: 'x' }, rec.postId, {
      take: 120,
      call: 120,
    });
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.value.mode, 'replay');
      assert.equal(r.value.counted, false);
    }
  });
});

describe('texts and helpers', () => {
  test('pinnedText without yesterday', () => {
    assert.equal(
      pinnedText(1, null),
      [
        "📻 BROADCAST #1: can you read the room? Guess where everyone else lands on today's question (your own opinion doesn't score).",
        `Post your result as a reply to this comment and argue your case. The game's "Post my result" button does it for you. Scores and the crowd's answer lock at 00:00 UTC.`,
      ].join('\n\n')
    );
  });

  test('pinnedText / finalText with the design example numbers', () => {
    const s = {
      day: 2,
      no: 2,
      subject: 'Reclining your seat on a plane',
      t: 114,
      n: 186,
      leanText: 'leans RUDE',
      topTuner: { name: 'abc', points: 100 },
    };
    assert.ok(
      pinnedText(3, s).endsWith(
        'Yesterday #2 "Reclining your seat on a plane": the crowd landed at 99.4 (leans RUDE), 186 players. Best guess: u/abc (100 pts).'
      )
    );
    assert.equal(
      finalText({ ...s, t: 150, n: 212, leanText: 'leans DELICACY' }),
      '🔒 FINAL: the crowd landed at 103.0 (leans DELICACY), 212 players. Best guess: u/abc (100 pts).'
    );
  });

  test('finalText / pinnedText under 20 real players say "expected crowd" with the real numbers', () => {
    const s = { day: 2, no: 2, subject: 'S', t: 150, n: 1, leanText: 'leans DELICACY', topTuner: null };
    assert.equal(
      finalText(s),
      '🔒 FINAL: the expected crowd landed at 103.0 (leans DELICACY): 1 real player, house estimate 91% of weight.'
    );
    assert.ok(pinnedText(3, s).includes('Yesterday #2 "S": the expected crowd landed at 103.0'));
  });

  test('pinnedText never contains a crowd value for today (P0-4)', () => {
    const text = pinnedText(1, null);
    assert.doesNotMatch(text, /\d+\.\d/);
  });

  test('lbScore: final·10000 + (1440 − minuteOfDay); earlier submit wins ties', () => {
    const midnight = Date.UTC(2026, 11, 9);
    assert.equal(lbScore(76, midnight + 14 * 3_600_000), 76 * 10_000 + (1440 - 840));
    assert.ok(lbScore(80, midnight + 60_000) > lbScore(80, midnight + 120_000));
    assert.ok(lbScore(81, midnight + 23 * 3_600_000) > lbScore(80, midnight));
  });

  test('runDailyJobs: closes yesterday, ensures today', async () => {
    const h = harness(1);
    await ensureDay(h, 1);
    h.at(2, 0, 2);
    const r = await runDailyJobs(h);
    assert.equal(r.close.status, 'closed');
    assert.equal(r.ensure.status, 'created');
    const again = await runDailyJobs(h);
    assert.equal(again.close.status, 'already');
    assert.equal(again.ensure.status, 'exists');
    assert.equal(h.io.count('post'), 2);
  });
});
