/**
 * Day lifecycle: pickBroadcast (§4.3), ensureDay and closeDay (§7.3), queue.
 * Everything is idempotent so the cron, the catch-up cron, the install
 * trigger and the mod menu can all call it safely.
 */
import {
  type Broadcast,
  type BroadcastPick,
  broadcastTitle,
  chooseBroadcast,
  parseBroadcastJson,
} from '../../shared/broadcasts.ts';
import { crowdIsAt, housePct, realPlayers } from '../../shared/copy.ts';
import { broadcastNo, dayNumber } from '../../shared/day.ts';
import {
  GREAT_GUESS_MIN,
  blendMedian,
  finalsCounts,
  histTotal,
  isEstimate,
  points,
  priorFromLean,
} from '../../shared/scoring.ts';
import {
  ARCHIVE_TTL_S,
  type DayRecord,
  KEYS,
  acquireLock,
  ensureFirstDay,
  parsePlay,
  readDay,
  readFirstDay,
  readTakes,
  serializePlay,
} from './store.ts';
import type { Deps, RedisLike } from './types.ts';

const log = (deps: Deps, ...args: unknown[]) => (deps.log ?? console.log)('[hfm]', ...args);

export const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** `leans RUDE` / `dead centre`, with the pole upper-cased (pinned/final text). */
const leanUpper = (t: number, b: Broadcast): string => {
  if (Math.abs(t - 100) <= 4) return 'right in the middle';
  return `leans ${(t < 100 ? b.poleA : b.poleB).toUpperCase()}`;
};

// ---------- pickBroadcast ----------

const readQueued = async (redis: RedisLike, day: number): Promise<Broadcast | null> => {
  const entries = await redis.zRange(KEYS.queue, day, day, { by: 'score' });
  // The newest queued entry for a day wins (queueBroadcast replaces older ones).
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = parseBroadcastJson(entries[i]?.member);
    if (b) return b;
  }
  return null;
};

const readUsed = async (redis: RedisLike): Promise<Record<string, number>> => {
  const raw = await redis.hGetAll(KEYS.used);
  const used: Record<string, number> = {};
  for (const [id, v] of Object.entries(raw)) {
    const n = Number(v);
    if (Number.isFinite(n)) used[id] = n;
  }
  return used;
};

/** Resolution order §4.3: queue → bundled day → reserve → rerun. */
export const pickBroadcast = async (
  redis: RedisLike,
  day: number
): Promise<BroadcastPick> => {
  const [queued, used] = await Promise.all([readQueued(redis, day), readUsed(redis)]);
  return chooseBroadcast(day, { queued, used });
};

/** Mod queue (menu form): replaces any earlier queued entry for that day. */
export const queueBroadcast = async (
  redis: RedisLike,
  day: number,
  b: Broadcast
): Promise<void> => {
  await redis.zRemRangeByScore(KEYS.queue, day, day);
  await redis.zAdd(KEYS.queue, { member: JSON.stringify(b), score: day });
};

// ---------- texts ----------

export type DaySummary = {
  day: number;
  /** Player-facing broadcast number (#1 = first broadcast of the install). */
  no: number;
  subject: string;
  t: number;
  n: number;
  leanText: string;
  topTuner: { name: string; points: number } | null;
};

export const topTuners = async (
  redis: RedisLike,
  day: number,
  count: number
): Promise<{ userId: string; name: string; points: number }[]> => {
  const rows = await redis.zRange(KEYS.lb(day), 0, count - 1, {
    by: 'rank',
    reverse: true,
  });
  return Promise.all(
    rows.map(async (r) => ({
      userId: r.member,
      name: (await redis.hGet(KEYS.user(r.member), 'name')) || 'anonymous',
      points: Math.floor(r.score / 10_000),
    }))
  );
};

/**
 * `the crowd landed at 103.0 (leans DELICACY), 212 players` or, while the
 * crowd is mostly the house estimate (n < 20 real players),
 * `the expected crowd landed at 99.7 (leans RUDE): 3 real players, house estimate 77% of weight`.
 * Only ever built for closed days (the crowd value is public after settlement).
 */
export const crowdSummary = (s: DaySummary): string =>
  isEstimate(s.n)
    ? `${crowdIsAt(s.t, s.n, false)} (${s.leanText}): ${realPlayers(s.n)}, house estimate ${housePct(s.n)}% of weight`
    : `${crowdIsAt(s.t, s.n, false)} (${s.leanText}), ${s.n} ${s.n === 1 ? 'player' : 'players'}`;

/**
 * Pinned comment for broadcast `no` (§7.3 ensureDay step 5). Never contains
 * today's crowd value: only yesterday's, and only once it was settled.
 */
export const pinnedText = (no: number, yesterday: DaySummary | null): string => {
  const lines = [
    `📻 BROADCAST #${no}: can you read the room? Guess where everyone else lands on today's question (your own opinion doesn't score).`,
    `Post your result as a reply to this comment and argue your case. The game's "Post my result" button does it for you. Scores and the crowd's answer lock at 00:00 UTC.`,
  ];
  if (yesterday) {
    const top = yesterday.topTuner
      ? ` Best guess: u/${yesterday.topTuner.name} (${yesterday.topTuner.points} pts).`
      : '';
    lines.push(`Yesterday #${yesterday.no} "${yesterday.subject}": ${crowdSummary(yesterday)}.${top}`);
  }
  return lines.join('\n\n');
};

/** The settlement reply (after 00:00 UTC): the first time the crowd value is posted. */
export const finalText = (s: DaySummary): string =>
  `🔒 FINAL: ${crowdSummary(s)}` +
  (s.topTuner ? `. Best guess: u/${s.topTuner.name} (${s.topTuner.points} pts).` : '.');

const summarizeClosed = async (
  redis: RedisLike,
  rec: DayRecord
): Promise<DaySummary | null> => {
  if (rec.status !== 'closed' || rec.tFinal === null) return null;
  const [[top], firstDay] = await Promise.all([topTuners(redis, rec.day, 1), readFirstDay(redis)]);
  return {
    day: rec.day,
    no: broadcastNo(rec.day, firstDay),
    subject: rec.broadcast.subject,
    t: rec.tFinal,
    n: rec.nFinal ?? 0,
    leanText: leanUpper(rec.tFinal, rec.broadcast),
    topTuner: top ? { name: top.name, points: top.points } : null,
  };
};

// ---------- ensureDay ----------

export type EnsureResult =
  | { status: 'exists' | 'created' | 'repaired'; day: number; postId: string; permalink: string | null; commentId: string | null }
  | { status: 'busy'; day: number };

/**
 * Creates broadcast N's post + pinned comment if missing (§7.3 ensureDay).
 * Idempotent: guarded by the post mapping and a `set NX` lock; a day whose
 * pinned comment failed earlier gets the comment retried ("repaired").
 */
export const ensureDay = async (deps: Deps, day: number): Promise<EnsureResult> => {
  const { redis, io } = deps;
  // Numbering starts at this install's first broadcast (#1), never #0.
  const firstDay = await ensureFirstDay(redis, day);
  const no = broadcastNo(day, firstDay);
  const existing = await readDay(redis, day);
  if (existing?.postId && existing.commentId) {
    return {
      status: 'exists',
      day,
      postId: existing.postId,
      permalink: existing.permalink,
      commentId: existing.commentId,
    };
  }

  if (!(await acquireLock(redis, KEYS.lockEnsure(day)))) {
    log(deps, `ensureDay(${day}) busy`);
    return { status: 'busy', day };
  }

  try {
    let rec = await readDay(redis, day);
    let created = false;

    if (!rec?.postId) {
      const pick = await pickBroadcast(redis, day);
      const b = pick.broadcast;
      const post = await io.submitBroadcastPost({
        title: broadcastTitle(no, b, pick.source === 'rerun'),
        day,
      });
      const fields: Record<string, string> = {
        postId: post.id,
        permalink: post.permalink,
        broadcastId: b.id,
        broadcast: JSON.stringify(b),
        source: pick.source,
        status: 'live',
        openedAt: String(deps.now()),
        priorMean: String(b.priorMean),
        priorSd: String(b.priorSd),
      };
      if (pick.rerunOfDay !== null) fields['rerunOfDay'] = String(pick.rerunOfDay);
      await redis.hSet(KEYS.day(day), fields);
      await redis.set(KEYS.post(post.id), String(day));
      await redis.hSet(KEYS.used, { [b.id]: String(day) });
      await redis.hSet(KEYS.meta, { lastEnsuredDay: String(day) });
      log(deps, `ensureDay(${day}) post ${post.id} (${pick.source} ${b.id})`);
      created = true;
      rec = await readDay(redis, day);
    }
    if (!rec?.postId) throw new Error(`day ${day} record missing after create`);

    let commentId = rec.commentId;
    if (!commentId) {
      try {
        const prev = await readDay(redis, day - 1);
        const yesterday = prev ? await summarizeClosed(redis, prev) : null;
        const c = await io.postPinnedComment(rec.postId, pinnedText(no, yesterday));
        commentId = c.id;
        await redis.hSet(KEYS.day(day), {
          commentId: c.id,
          stickied: c.stickied ? '1' : '0',
        });
        log(deps, `ensureDay(${day}) pinned ${c.id} stickied=${c.stickied}`);
      } catch (e) {
        // Keep the post; the next ensure run retries the comment.
        log(deps, `ensureDay(${day}) pinned comment FAILED`, errorText(e));
      }
    }

    return {
      status: created ? 'created' : 'repaired',
      day,
      postId: rec.postId,
      permalink: rec.permalink,
      commentId,
    };
  } finally {
    await redis.del(KEYS.lockEnsure(day));
  }
};

// ---------- closeDay ----------

export type CloseResult =
  | { status: 'closed' | 'already'; day: number; tFinal: number; nFinal: number; rescored: number }
  | { status: 'missing' | 'busy' | 'notYet'; day: number };

/** Leaderboard score: final·10000 + (1440 − minuteOfDay), so earlier submits win ties. */
export const lbScore = (final: number, atMs: number): number => {
  const minuteOfDay = Math.floor((((atMs % 86_400_000) + 86_400_000) % 86_400_000) / 60_000);
  return final * 10_000 + (1440 - minuteOfDay);
};

/**
 * Freezes T_final for day N, rescores every on-air play, fills the
 * leaderboard and the user stats, then posts the FINAL reply (§7.3 closeDay).
 * Refuses to close today or a future day unless `force` (mod menu).
 */
export const closeDay = async (
  deps: Deps,
  day: number,
  opts: { force?: boolean } = {}
): Promise<CloseResult> => {
  const { redis } = deps;
  const rec = await readDay(redis, day);
  if (!rec) return { status: 'missing', day };
  if (rec.status === 'closed' && rec.tFinal !== null) {
    return { status: 'already', day, tFinal: rec.tFinal, nFinal: rec.nFinal ?? 0, rescored: 0 };
  }
  if (!opts.force && day >= dayNumber(deps.now())) return { status: 'notYet', day };
  if (!(await acquireLock(redis, KEYS.lockClose(day)))) return { status: 'busy', day };

  try {
    const hist = await readTakes(redis, day);
    const prior = priorFromLean(rec.broadcast.priorMean, rec.broadcast.priorSd);
    const tFinal = blendMedian(hist, prior);
    const nFinal = histTotal(hist);

    let rescored = 0;
    /** Every on-air final (also ones a crashed earlier run already wrote), for ranks (V3-B #8). */
    const finals: number[] = [];
    const plays = await redis.hGetAll(KEYS.plays(day));
    for (const [userId, json] of Object.entries(plays)) {
      const play = parsePlay(json);
      if (!play || play.mode !== 'onair') continue;
      if (play.final !== null) {
        finals.push(play.final);
        continue;
      }
      const final = points(play.call, tFinal);
      finals.push(final);
      await redis.zAdd(KEYS.lb(day), { member: userId, score: lbScore(final, play.at) });
      const userKey = KEYS.user(userId);
      await redis.hIncrBy(userKey, 'totalFinal', final);
      await redis.hIncrBy(userKey, 'scored', 1);
      if (final >= GREAT_GUESS_MIN) await redis.hIncrBy(userKey, 'hits80', 1);
      const best = Number((await redis.hGet(userKey, 'best')) ?? '-1');
      if (!(best >= final)) await redis.hSet(userKey, { best: String(final) });
      await redis.hSet(KEYS.plays(day), {
        [userId]: serializePlay({ ...play, final }),
      });
      rescored++;
    }

    await redis.hSet(KEYS.day(day), {
      status: 'closed',
      tFinal: String(tFinal),
      nFinal: String(nFinal),
      finals: JSON.stringify(finalsCounts(finals)),
      closedAt: String(deps.now()),
    });
    const lastClosed = Number((await redis.hGet(KEYS.meta, 'lastClosedDay')) ?? '0');
    if (!(lastClosed >= day)) await redis.hSet(KEYS.meta, { lastClosedDay: String(day) });
    await redis.expire(KEYS.plays(day), ARCHIVE_TTL_S);
    await redis.expire(KEYS.lb(day), ARCHIVE_TTL_S);
    log(deps, `closeDay(${day}) T_final=${tFinal} n=${nFinal} rescored=${rescored}`);

    if (rec.commentId) {
      const closed = await readDay(redis, day);
      const summary = closed ? await summarizeClosed(redis, closed) : null;
      if (summary) {
        try {
          await deps.io.replyAsApp(rec.commentId, finalText(summary));
        } catch (e) {
          log(deps, `closeDay(${day}) FINAL reply FAILED`, errorText(e));
        }
      }
    }
    return { status: 'closed', day, tFinal, nFinal, rescored };
  } finally {
    await redis.del(KEYS.lockClose(day));
  }
};

/** Scheduler body for both crons: close yesterday (if open), then ensure today. */
export const runDailyJobs = async (
  deps: Deps
): Promise<{ close: CloseResult; ensure: EnsureResult }> => {
  const cur = dayNumber(deps.now());
  const close = await closeDay(deps, cur - 1);
  const ensure = await ensureDay(deps, cur);
  return { close, ensure };
};
