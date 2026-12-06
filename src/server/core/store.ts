/**
 * Redis model (design §7.1). All keys use the `hfm:` prefix.
 * Parsing is explicit (no casts): Redis returns strings, we validate them.
 */
import {
  type Broadcast,
  type BroadcastSource,
  parseBroadcastJson,
} from '../../shared/broadcasts.ts';
import type { PlayMode, StreakState } from '../../shared/day.ts';
import { histFromHash, isGridPos } from '../../shared/scoring.ts';
import type { RedisLike } from './types.ts';

export const KEYS = {
  day: (n: number) => `hfm:day:${n}`,
  post: (postId: string) => `hfm:post:${postId}`,
  takes: (n: number) => `hfm:takes:${n}`,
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

export const parseUserHash = (h: Record<string, string>): UserRecord => ({
  name: h['name'] ?? '',
  streak: int(h['streak']) ?? 0,
  maxStreak: int(h['maxStreak']) ?? 0,
  lastDay: int(h['lastDay']) ?? 0,
  played: int(h['played']) ?? 0,
  totalFinal: int(h['totalFinal']) ?? 0,
  scored: int(h['scored']) ?? 0,
  best: int(h['best']),
  hits80: int(h['hits80']) ?? 0,
  onboarded: h['onboarded'] === '1',
  subscribed: h['subscribed'] === '1',
});

export const readUser = async (redis: RedisLike, userId: string): Promise<UserRecord> =>
  parseUserHash(await redis.hGetAll(KEYS.user(userId)));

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
