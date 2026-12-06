/**
 * Redis model (design §7.1). All keys use the `hfm:` prefix.
 * Parsing is explicit (no casts): Redis returns strings, we validate them.
 */
import {
  type Broadcast,
  type BroadcastSource,
  parseBroadcastJson,
} from '../../shared/broadcasts.ts';
import { type PlayMode, type StreakState, broadcastNo } from '../../shared/day.ts';
import { histFromHash, isGridPos } from '../../shared/scoring.ts';
import type { RedisLike } from './types.ts';

export const KEYS = {
  day: (n: number) => `hfm:day:${n}`,
  post: (postId: string) => `hfm:post:${postId}`,
  takes: (n: number) => `hfm:takes:${n}`,
  /** V3-B #9: crowd guesses (calls) histogram, field `p` → count, like takes. */
  calls: (n: number) => `hfm:calls:${n}`,
  n: (n: number) => `hfm:n:${n}`,
  plays: (n: number) => `hfm:plays:${n}`,
  lb: (n: number) => `hfm:lb:${n}`,
  user: (userId: string) => `hfm:user:${userId}`,
  queue: 'hfm:queue',
  used: 'hfm:used',
  meta: 'hfm:meta',
  lockEnsure: (n: number) => `hfm:lock:ensure:${n}`,
  lockClose: (n: number) => `hfm:lock:close:${n}`,
} as const;

export const LOCK_TTL_MS = 5 * 60_000;
/** Plays and leaderboard expire 30 days after close (§7.1). */
export const ARCHIVE_TTL_S = 30 * 86_400;

const int = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

// ---------- day ----------

export type DayStatus = 'live' | 'closed';

export type DayRecord = {
  day: number;
  postId: string | null;
  permalink: string | null;
  commentId: string | null;
  status: DayStatus;
  broadcast: Broadcast;
  source: BroadcastSource;
  rerunOfDay: number | null;
  openedAt: number | null;
  tFinal: number | null;
  nFinal: number | null;
  /** V3-B #8: final score counts of the ranked (on-air) players, written by closeDay. */
  finals: Record<string, number> | null;
};

/** `{"84":3}` → counts; null when missing or malformed. Keeps only 0..100 → positive integers. */
export const parseFinals = (json: string | undefined): Record<string, number> | null => {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const p = Number(k);
    if (Number.isInteger(p) && p >= 0 && p <= 100 && typeof v === 'number' && Number.isInteger(v) && v > 0) {
      out[String(p)] = v;
    }
  }
  return out;
};

const SOURCES: readonly BroadcastSource[] = ['queue', 'scheduled', 'reserve', 'rerun'];
const asSource = (v: string | undefined): BroadcastSource =>
  SOURCES.find((s) => s === v) ?? 'scheduled';

export const parseDayHash = (
  day: number,
  h: Record<string, string>
): DayRecord | null => {
  const broadcast = parseBroadcastJson(h['broadcast']);
  if (!broadcast) return null;
  return {
    day,
    postId: h['postId'] || null,
    permalink: h['permalink'] || null,
    commentId: h['commentId'] || null,
    status: h['status'] === 'closed' ? 'closed' : 'live',
    broadcast,
    source: asSource(h['source']),
    rerunOfDay: int(h['rerunOfDay']),
    openedAt: int(h['openedAt']),
    tFinal: int(h['tFinal']),
    nFinal: int(h['nFinal']),
    finals: parseFinals(h['finals']),
  };
};

export const readDay = async (
  redis: RedisLike,
  day: number
): Promise<DayRecord | null> => parseDayHash(day, await redis.hGetAll(KEYS.day(day)));

export const dayForPost = async (
  redis: RedisLike,
  postId: string | undefined
): Promise<number | null> => {
  if (!postId) return null;
  return int(await redis.get(KEYS.post(postId)));
};

export const readTakes = async (redis: RedisLike, day: number): Promise<number[]> =>
  histFromHash(await redis.hGetAll(KEYS.takes(day)));

export const readCalls = async (redis: RedisLike, day: number): Promise<number[]> =>
  histFromHash(await redis.hGetAll(KEYS.calls(day)));

export const readListeners = async (redis: RedisLike, day: number): Promise<number> =>
  int(await redis.get(KEYS.n(day))) ?? 0;

// ---------- plays ----------

export type PlayRecord = {
  take: number;
  call: number;
  /** Score at submit time; null until computed. */
  live: number | null;
  /** Final score written by closeDay. */
  final: number | null;
  /** Submit time, ms since epoch. */
  at: number;
  mode: PlayMode;
  shared: boolean;
};

export const serializePlay = (p: PlayRecord): string => JSON.stringify(p);

export const parsePlay = (json: string | undefined): PlayRecord | null => {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const o: Record<string, unknown> = { ...raw };
  const take = o['take'];
  const call = o['call'];
  if (!isGridPos(take) || !isGridPos(call)) return null;
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  return {
    take,
    call,
    live: num(o['live']),
    final: num(o['final']),
    at: num(o['at']) ?? 0,
    mode: o['mode'] === 'replay' ? 'replay' : 'onair',
    shared: o['shared'] === true || o['shared'] === 1,
  };
};

export const readPlay = async (
  redis: RedisLike,
  day: number,
  userId: string
): Promise<PlayRecord | null> => parsePlay(await redis.hGet(KEYS.plays(day), userId));

// ---------- user ----------

export type UserRecord = StreakState & {
  name: string;
  played: number;
  /** Sum of final scores over closed on-air days. */
  totalFinal: number;
  /** Number of closed on-air days included in totalFinal. */
  scored: number;
  best: number | null;
  hits80: number;
  onboarded: boolean;
  /** Joined the subreddit through the end-card button (no read API for this). */
  subscribed: boolean;
};

export const parseUserHash = (h: Record<string, string>): UserRecord => {
  const lastDay = int(h['lastDay']);
  // A recorded on-air day means at least a 1-day streak. Heals records written
  // when day 0 was mistaken for "never played" (V3-A P1-12).
  const streak = Math.max(int(h['streak']) ?? 0, lastDay === null ? 0 : 1);
  return {
    name: h['name'] ?? '',
    streak,
    maxStreak: Math.max(int(h['maxStreak']) ?? 0, streak),
    lastDay,
    played: int(h['played']) ?? 0,
    totalFinal: int(h['totalFinal']) ?? 0,
    scored: int(h['scored']) ?? 0,
    best: int(h['best']),
    hits80: int(h['hits80']) ?? 0,
    onboarded: h['onboarded'] === '1',
    subscribed: h['subscribed'] === '1',
  };
};

export const readUser = async (redis: RedisLike, userId: string): Promise<UserRecord> =>
  parseUserHash(await redis.hGetAll(KEYS.user(userId)));

// ---------- broadcast numbering (V3-A P1-13) ----------

/** `hfm:meta.firstDay`: internal day of this installation's first broadcast (#1). */
export const readFirstDay = async (redis: RedisLike): Promise<number | null> =>
  int(await redis.hGet(KEYS.meta, 'firstDay'));

/** How far back ensureFirstDay looks for broadcasts made before numbering existed. */
export const FIRST_DAY_SCAN = 60;

/**
 * Sets `hfm:meta.firstDay` once and never changes it afterwards. Called by
 * ensureDay (install trigger, crons, mod menu) before it numbers a post.
 * The first time, it starts from `day` (or the older `lastEnsuredDay` of an
 * install that predates numbering) and walks back over existing day records,
 * so posts made before this field existed keep a stable number. Returns it.
 */
export const ensureFirstDay = async (redis: RedisLike, day: number): Promise<number> => {
  const existing = await readFirstDay(redis);
  if (existing !== null) return existing;
  const lastEnsured = int(await redis.hGet(KEYS.meta, 'lastEnsuredDay'));
  let first = lastEnsured === null ? day : Math.min(day, lastEnsured);
  for (let i = 0; i < FIRST_DAY_SCAN; i++) {
    if (!(await redis.hGet(KEYS.day(first - 1), 'broadcast'))) break;
    first--;
  }
  await redis.hSet(KEYS.meta, { firstDay: String(first) });
  return first;
};

/** Player-facing broadcast number for an internal day (#1 = first broadcast of the install). */
export const readBroadcastNo = async (redis: RedisLike, day: number): Promise<number> =>
  broadcastNo(day, await readFirstDay(redis));

// ---------- locks ----------

/**
 * `SET key token NX` with expiry. True if this caller holds the lock.
 * The return value of Devvit's `set` with NX is not documented, so we write a
 * unique token and read it back instead of trusting the reply.
 * Expiry uses the real clock (Devvit converts it with Date.now()), never the
 * time-travel offset.
 */
export const acquireLock = async (
  redis: RedisLike,
  key: string,
  ttlMs: number = LOCK_TTL_MS
): Promise<boolean> => {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await redis.set(key, token, {
    nx: true,
    expiration: new Date(Date.now() + ttlMs),
  });
  return (await redis.get(key)) === token;
};
