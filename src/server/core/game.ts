/**
 * Player-facing game logic behind /api/init, /submit, /signal, /share, /logbook
 * (design §7.3). Routes only translate HTTP ↔ these functions.
 */
import type {
  InitResponse,
  LogbookEntry,
  LogbookResponse,
  PlayResult,
  ShareResponse,
  SubscribeResponse,
  UserSummary,
  YesterdaySummary,
} from '../../shared/api.ts';
import {
  applyOnAirPlay,
  broadcastNo,
  closesAtMs,
  dayNumber,
  displayedStreak,
  playMode,
  streakLost,
} from '../../shared/day.ts';
import {
  GREAT_GUESS_MIN,
  GUESS_LAYER_MIN_N,
  type Prior,
  band,
  blendMedian,
  clampGrid,
  finalRank,
  formula,
  guessBins,
  histTotal,
  histogramBars,
  houseWeight,
  listenerPins,
  liveScoreRange,
  percentile,
  points,
  priorFromLean,
  round4,
  sideCounts,
  signalBars,
} from '../../shared/scoring.ts';
import { type ShareInput, appShareText, sanitizeWhy, shareText } from '../../shared/share.ts';
import { closeDay, errorText, topTuners } from './days.ts';
import {
  type DayRecord,
  KEYS,
  type PlayRecord,
  type UserRecord,
  acquireLock,
  dayForPost,
  readDay,
  readFirstDay,
  readListeners,
  readCalls,
  readPlay,
  readTakes,
  readUser,
  serializePlay,
} from './store.ts';
import type { Deps, Viewer } from './types.ts';

export type Fail = { ok: false; code: 400 | 401 | 404 | 409 | 502 | 503; message: string };
export type Outcome<T> = { ok: true; value: T } | Fail;

const fail = (code: Fail['code'], message: string): Fail => ({ ok: false, code, message });

/**
 * One concise `[hfm] …` line for platform verification (`devvit logs`).
 * Never pass personal text (the why, usernames) into it.
 */
const info = (deps: Deps, line: string): void => (deps.log ?? console.log)(`[hfm] ${line}`);

// ---------- pure builders ----------

export type BuildPlayInput = {
  day: number;
  /** Player-facing broadcast number. */
  no: number;
  record: PlayRecord;
  /** Real takes histogram (includes the player's take for on-air plays). */
  hist: readonly number[];
  /** Real crowd guesses (calls) histogram, same shape (V3-B #9). */
  calls: readonly number[];
  prior: Prior;
  closed: boolean;
  tFinal: number | null;
  streak: number;
  alreadyPlayed: boolean;
};

/** Builds the PlayResult shown on the reveal (T, score, formula, histogram…). */
export const buildPlayResult = (i: BuildPlayInput): PlayResult => {
  const { record } = i;
  const final = i.closed && i.tFinal !== null;
  const t = final && i.tFinal !== null ? i.tFinal : blendMedian(i.hist, i.prior);
  const pts = points(record.call, t);
  const f = formula(record.call, t);
  const n = histTotal(i.hist);
  return {
    type: 'play',
    day: i.day,
    no: i.no,
    mode: record.mode,
    take: record.take,
    call: record.call,
    t,
    points: pts,
    band: band(pts),
    bars: signalBars(pts),
    status: final ? 'final' : 'live',
    submitPoints: record.live ?? pts,
    finalPoints: final ? pts : null,
    range:
      final || record.mode === 'replay' ? null : liveScoreRange(record.call, t, i.hist, i.prior),
    offMhz: f.offMhz,
    formula: f.text,
    n,
    houseWeight: round4(houseWeight(n)),
    hist: histogramBars(i.hist, i.prior),
    // Counted from recorded guesses (≤ n), so days that predate the calls key stay hidden.
    guesses: histTotal(i.calls) >= GUESS_LAYER_MIN_N ? guessBins(i.calls) : null,
    pins: listenerPins(i.hist),
    percentile: percentile(i.hist, record.take, record.mode === 'onair'),
    side: sideCounts(i.hist, record.take, record.mode === 'onair'),
    streak: i.streak,
    alreadyPlayed: i.alreadyPlayed,
    counted: record.mode === 'onair',
    shared: record.shared,
    closesAt: closesAtMs(i.day),
  };
};

/**
 * Stats tiles. Uses final scores; `pending` is today's live score while the
 * day is not closed yet (design §3.4 fallback).
 */
export const userSummary = (
  u: UserRecord,
  currentDay: number,
  pending: number | null
): UserSummary => {
  const total = u.totalFinal + (pending ?? 0);
  const count = u.scored + (pending === null ? 0 : 1);
  const best =
    pending === null ? u.best : u.best === null ? pending : Math.max(u.best, pending);
  return {
    name: u.name,
    streak: displayedStreak(u, currentDay),
    maxStreak: u.maxStreak,
    streakLost: streakLost(u, currentDay),
    played: u.played,
    avg: count > 0 ? Math.round(total / count) : null,
    best,
    hits80: u.hits80 + (pending !== null && pending >= GREAT_GUESS_MIN ? 1 : 0),
    onboarded: u.onboarded,
    subscribed: u.subscribed,
  };
};

export type ParsedSubmit = { take: number; call: number };

/** Validates and clamps the submit body: numbers required, rounded into 0..200. */
export const parseSubmitBody = (body: unknown): ParsedSubmit | null => {
  if (typeof body !== 'object' || body === null) return null;
  const o: Record<string, unknown> = { ...body };
  const take = o['take'];
  const call = o['call'];
  if (typeof take !== 'number' || typeof call !== 'number') return null;
  if (!Number.isFinite(take) || !Number.isFinite(call)) return null;
  return { take: clampGrid(take), call: clampGrid(call) };
};

const priorOf = (rec: DayRecord): Prior =>
  priorFromLean(rec.broadcast.priorMean, rec.broadcast.priorSd);

const resultFor = async (
  deps: Deps,
  rec: DayRecord,
  record: PlayRecord,
  userId: string,
  alreadyPlayed: boolean
): Promise<PlayResult> => {
  const [hist, calls, user, firstDay] = await Promise.all([
    readTakes(deps.redis, rec.day),
    readCalls(deps.redis, rec.day),
    readUser(deps.redis, userId),
    readFirstDay(deps.redis),
  ]);
  return buildPlayResult({
    day: rec.day,
    no: broadcastNo(rec.day, firstDay),
    record,
    hist,
    calls,
    prior: priorOf(rec),
    closed: rec.status === 'closed',
    tFinal: rec.tFinal,
    streak: displayedStreak(user, dayNumber(deps.now())),
    alreadyPlayed,
  });
};

// ---------- /api/init ----------

export const getInit = async (
  deps: Deps,
  viewer: Viewer,
  postId: string
): Promise<InitResponse> => {
  const { redis } = deps;
  const currentDay = dayNumber(deps.now());
  const username = viewer.username ?? 'anonymous';
  const day = await dayForPost(redis, postId);
  const rec = day === null ? null : await readDay(redis, day);

  const base: InitResponse = {
    type: 'init',
    postId,
    username,
    subredditName: viewer.subredditName ?? '',
    currentDay,
    day: null,
    no: null,
    mode: 'notBroadcast',
    status: null,
    broadcast: null,
    listeners: 0,
    closesAt: null,
    user: null,
    play: null,
    yesterday: null,
  };
  if (day === null || !rec) return base;

  const closed = rec.status === 'closed';
  const [listeners, yesterdayRec, firstDay] = await Promise.all([
    readListeners(redis, day),
    readDay(redis, day - 1),
    readFirstDay(redis),
  ]);

  let user: UserSummary | null = null;
  let play: PlayResult | null = null;
  let yourYesterday: PlayRecord | null = null;
  if (viewer.userId) {
    const [u, record, yRecord] = await Promise.all([
      readUser(redis, viewer.userId),
      readPlay(redis, day, viewer.userId),
      readPlay(redis, day - 1, viewer.userId),
    ]);
    yourYesterday = yRecord;
    if (record) play = await resultFor(deps, rec, record, viewer.userId, true);
    const pending =
      play && play.counted && play.status === 'live' && day === currentDay ? play.points : null;
    user = userSummary({ ...u, name: u.name || username }, currentDay, pending);
  }

  let yesterday: YesterdaySummary | null = null;
  if (yesterdayRec) {
    const yClosed = yesterdayRec.status === 'closed';
    // V3-B #8: standing from the counts closeDay stored; on-air plays only.
    const yourRank =
      yClosed && yesterdayRec.finals && yourYesterday?.mode === 'onair' && yourYesterday.final !== null
        ? finalRank(yesterdayRec.finals, yourYesterday.final)
        : null;
    yesterday = {
      day: yesterdayRec.day,
      no: broadcastNo(yesterdayRec.day, firstDay),
      subject: yesterdayRec.broadcast.subject,
      poleA: yesterdayRec.broadcast.poleA,
      poleB: yesterdayRec.broadcast.poleB,
      tFinal: yClosed ? yesterdayRec.tFinal : null,
      n: yClosed ? (yesterdayRec.nFinal ?? 0) : await readListeners(redis, day - 1),
      yourFinal: yClosed ? (yourYesterday?.final ?? null) : null,
      yourRank,
      permalink: yesterdayRec.permalink,
    };
  }

  return {
    ...base,
    day,
    no: broadcastNo(day, firstDay),
    mode: viewer.userId ? playMode(day, currentDay, closed) : 'loggedOut',
    status: closed ? 'closed' : 'live',
    broadcast: {
      id: rec.broadcast.id,
      subject: rec.broadcast.subject,
      question: rec.broadcast.question,
      poleA: rec.broadcast.poleA,
      poleB: rec.broadcast.poleB,
      rerunOfDay: rec.rerunOfDay,
    },
    listeners,
    closesAt: closesAtMs(day),
    user,
    play,
    yesterday,
  };
};

// ---------- /api/submit ----------

const loadBroadcastDay = async (
  deps: Deps,
  postId: string | undefined
): Promise<Outcome<DayRecord>> => {
  const day = await dayForPost(deps.redis, postId);
  if (day === null) return fail(404, 'This post is not a Hivemind FM broadcast');
  const rec = await readDay(deps.redis, day);
  if (!rec) return fail(404, `Broadcast #${day} not found`);
  return { ok: true, value: rec };
};

export const submitPlay = async (
  deps: Deps,
  viewer: Viewer,
  postId: string | undefined,
  body: unknown
): Promise<Outcome<PlayResult>> => {
  const { redis } = deps;
  const userId = viewer.userId;
  if (!userId) return fail(401, 'Log in to play');
  const input = parseSubmitBody(body);
  if (!input) return fail(400, 'take and call must be numbers on the 0..200 dial');

  const loaded = await loadBroadcastDay(deps, postId);
  if (!loaded.ok) return loaded;
  let rec = loaded.value;
  const day = rec.day;
  const nowMs = deps.now();
  const cur = dayNumber(nowMs);
  if (day > cur) return fail(409, `Broadcast #${day} is not on air yet`);

  // Day rolled over but the close job hasn't run: close it now so the
  // replay is scored against a frozen T_final.
  if (day < cur && rec.status !== 'closed') {
    await closeDay(deps, day);
    rec = (await readDay(redis, day)) ?? rec;
  }
  const mode = playMode(day, cur, rec.status === 'closed');

  const record: PlayRecord = {
    take: input.take,
    call: input.call,
    live: null,
    final: null,
    at: nowMs,
    mode,
    shared: false,
  };
  const inserted = await redis.hSetNX(KEYS.plays(day), userId, serializePlay(record));
  if (inserted === 0) {
    const existing = await readPlay(redis, day, userId);
    if (existing) {
      return { ok: true, value: await resultFor(deps, rec, existing, userId, true) };
    }
    return fail(409, 'Already played');
  }

  const userKey = KEYS.user(userId);
  if (mode === 'onair') {
    await redis.hIncrBy(KEYS.takes(day), String(input.take), 1);
    await redis.hIncrBy(KEYS.calls(day), String(input.call), 1);
    await redis.incrBy(KEYS.n(day), 1);
    const user = await readUser(redis, userId);
    const s = applyOnAirPlay(user, day);
    await redis.hSet(userKey, {
      streak: String(s.streak),
      maxStreak: String(s.maxStreak),
      lastDay: String(s.lastDay),
    });
    await redis.hIncrBy(userKey, 'played', 1);
  }
  // Finishing a play completes the first-play onboarding (§6.2).
  await redis.hSet(userKey, { onboarded: '1' });
  if (viewer.username) await redis.hSet(userKey, { name: viewer.username });

  const result = await resultFor(deps, rec, record, userId, false);
  const stored: PlayRecord = {
    ...record,
    live: result.points,
    final: mode === 'replay' ? result.points : null,
  };
  await redis.hSet(KEYS.plays(day), { [userId]: serializePlay(stored) });
  info(deps, `submit ok day=${day} n=${result.n} mode=${mode}`);
  return { ok: true, value: { ...result, submitPoints: result.points } };
};

// ---------- /api/signal ----------

export const getSignal = async (
  deps: Deps,
  viewer: Viewer,
  postId: string | undefined
): Promise<Outcome<PlayResult>> => {
  if (!viewer.userId) return fail(401, 'Log in to play');
  const loaded = await loadBroadcastDay(deps, postId);
  if (!loaded.ok) return loaded;
  const record = await readPlay(deps.redis, loaded.value.day, viewer.userId);
  if (!record) return fail(404, "You haven't played this one yet");
  return {
    ok: true,
    value: await resultFor(deps, loaded.value, record, viewer.userId, true),
  };
};

// ---------- /api/share ----------

export const shareLockKey = (day: number, userId: string) =>
  `hfm:lock:share:${day}:${userId}`;

export const sharePlay = async (
  deps: Deps,
  viewer: Viewer,
  postId: string | undefined,
  body: unknown
): Promise<Outcome<ShareResponse>> => {
  const { redis, io } = deps;
  const userId = viewer.userId;
  if (!userId) return fail(401, 'Log in to post');
  const fields: Record<string, unknown> =
    typeof body === 'object' && body !== null ? { ...body } : {};
  const why = sanitizeWhy(fields['why']);
  if (!why.ok) return fail(400, why.error);

  const loaded = await loadBroadcastDay(deps, postId);
  if (!loaded.ok) return loaded;
  const rec = loaded.value;
  const record = await readPlay(redis, rec.day, userId);
  if (!record) return fail(404, 'Play before posting');
  if (record.shared) return fail(409, 'Already posted to the comments');
  if (!rec.commentId) return fail(503, 'The comment thread is not ready yet');
  if (!(await acquireLock(redis, shareLockKey(rec.day, userId), 60_000))) {
    return fail(409, 'Already posting…');
  }

  try {
    const result = await resultFor(deps, rec, record, userId, true);
    const name = viewer.username ?? 'someone';
    // Before settlement this carries only the score and the absolute miss
    // distance (shareText / appShareText enforce it, V3-A P0-4).
    const input: ShareInput = {
      no: result.no,
      subject: rec.broadcast.subject,
      poleA: rec.broadcast.poleA,
      poleB: rec.broadcast.poleB,
      take: record.take,
      call: record.call,
      t: result.t,
      n: result.n,
      points: result.points,
      statusLabel:
        record.mode === 'replay' ? 'REPLAY' : result.status === 'final' ? 'FINAL' : 'LIVE',
      streak: result.streak,
      why: why.why,
    };

    let response: ShareResponse;
    const userText = shareText(input);
    try {
      const c = await io.replyAsUser(rec.commentId, userText);
      response = {
        type: 'share',
        mode: 'user',
        commentId: c.id,
        permalink: c.permalink,
        text: userText,
        userError: null,
      };
    } catch (userErr) {
      const appText = appShareText(name, input);
      try {
        const c = await io.replyAsApp(rec.commentId, appText);
        response = {
          type: 'share',
          mode: 'app',
          commentId: c.id,
          permalink: c.permalink,
          text: appText,
          userError: errorText(userErr),
        };
      } catch (appErr) {
        info(deps, `share FAILED user=${JSON.stringify(errorText(userErr))} app=${JSON.stringify(errorText(appErr))}`);
        return fail(502, `USER: ${errorText(userErr)}; APP: ${errorText(appErr)}`);
      }
    }

    await redis.hSet(KEYS.plays(rec.day), {
      [userId]: serializePlay({ ...record, shared: true }),
    });
    info(
      deps,
      `share ok mode=${response.mode} comment=${response.commentId}` +
        (response.userError === null ? '' : ` userError=${JSON.stringify(response.userError)}`)
    );
    return { ok: true, value: response };
  } finally {
    await redis.del(shareLockKey(rec.day, userId));
  }
};

// ---------- /api/logbook ----------

export const LOGBOOK_DAYS = 7;

export const getLogbook = async (deps: Deps, viewer: Viewer): Promise<LogbookResponse> => {
  const { redis } = deps;
  const currentDay = dayNumber(deps.now());
  const entries: LogbookEntry[] = [];
  const firstDay = await readFirstDay(redis);
  for (let d = currentDay - 1; d >= Math.max(1, currentDay - LOGBOOK_DAYS); d--) {
    const rec = await readDay(redis, d);
    if (!rec) continue;
    const closed = rec.status === 'closed';
    const play = viewer.userId ? await readPlay(redis, d, viewer.userId) : null;
    entries.push({
      day: d,
      no: broadcastNo(d, firstDay),
      subject: rec.broadcast.subject,
      poleA: rec.broadcast.poleA,
      poleB: rec.broadcast.poleB,
      status: closed ? 'closed' : 'live',
      tFinal: closed ? rec.tFinal : null,
      n: closed ? (rec.nFinal ?? 0) : await readListeners(redis, d),
      yourFinal: play?.mode === 'onair' ? play.final : null,
      yourLive: play?.mode === 'onair' ? play.live : null,
      yourTake: play ? play.take : null,
      yourCall: play ? play.call : null,
      yourReplay: play?.mode === 'replay',
      permalink: rec.permalink,
    });
  }
  const top = await topTuners(redis, currentDay - 1, 5);
  return {
    type: 'logbook',
    currentDay,
    entries,
    topTuners: top.map((t, i) => ({ rank: i + 1, name: t.name, points: t.points })),
  };
};

// ---------- /api/subscribe ----------

/**
 * JOIN r/<current subreddit> (§6.5). Runs as the user; on failure the response
 * says so (ok: false) and the client falls back to VISIT r/<name>.
 */
export const subscribeUser = async (
  deps: Deps,
  viewer: Viewer
): Promise<Outcome<SubscribeResponse>> => {
  if (!viewer.userId) return fail(401, 'Log in to join');
  const subredditName = viewer.subredditName ?? '';
  try {
    await deps.io.subscribeToCurrentSubreddit();
  } catch (e) {
    info(deps, `subscribe fallback ${JSON.stringify(errorText(e))}`);
    return { ok: true, value: { type: 'subscribe', ok: false, subredditName, error: errorText(e) } };
  }
  await deps.redis.hSet(KEYS.user(viewer.userId), { subscribed: '1' });
  info(deps, 'subscribe ok');
  return { ok: true, value: { type: 'subscribe', ok: true, subredditName, error: null } };
};

// ---------- DEV ONLY: reset my play (devvit.dev.json only, moderators only) ----------

export type DevResetResult =
  | { status: 'reset'; day: number; n: number; wasOnAir: boolean }
  | { status: 'none' | 'closed'; day: number }
  | { status: 'notBroadcast' | 'loggedOut' | 'notModerator' };

/**
 * DEV ONLY (M2-C playtest helper, menu "Hivemind FM (dev): reset my play").
 * C1: the menu item lives only in `devvit.dev.json` (playtest via
 * `npm run dev:test`), never in the production `devvit.json`, and this
 * refuses unless the invoking user moderates the installed subreddit (checked
 * server-side; nothing personal is logged).
 *
 * Removes the invoking user's play for the post's day so they can replay the
 * flow on the same post:
 * - on-air play on a live day: the vote is taken out of `hfm:takes` and the
 *   guess out of `hfm:calls` (fields deleted when they reach 0) and
 *   `hfm:n`, and `played` is decremented;
 * - replay (not counted): only the play record goes;
 * - on-air play on a closed day: refused, because T_final, the leaderboard and
 *   the user's final stats were already computed from it.
 * The streak is left alone: replaying the same day re-applies the same streak
 * (`applyOnAirPlay` is idempotent within a day). `onboarded` is cleared so the
 * first-play hints show again. A reply already posted to Reddit stays there.
 */
export const devResetPlay = async (
  deps: Deps,
  viewer: Viewer,
  postId: string | undefined
): Promise<DevResetResult> => {
  const { redis } = deps;
  const { userId, username, subredditName } = viewer;
  if (!userId || !username) return { status: 'loggedOut' };
  if (!subredditName || !(await deps.io.isModerator(subredditName, username))) {
    info(deps, 'dev reset refused: not a moderator');
    return { status: 'notModerator' };
  }
  const day = await dayForPost(redis, postId);
  const rec = day === null ? null : await readDay(redis, day);
  if (day === null || !rec) return { status: 'notBroadcast' };
  const play = await readPlay(redis, day, userId);
  if (!play) return { status: 'none', day };
  const wasOnAir = play.mode === 'onair';
  if (wasOnAir && rec.status === 'closed') return { status: 'closed', day };

  const userKey = KEYS.user(userId);
  if (wasOnAir) {
    const field = String(play.take);
    const left = await redis.hIncrBy(KEYS.takes(day), field, -1);
    if (left <= 0) await redis.hDel(KEYS.takes(day), [field]);
    const callField = String(play.call);
    const callsLeft = await redis.hIncrBy(KEYS.calls(day), callField, -1);
    if (callsLeft <= 0) await redis.hDel(KEYS.calls(day), [callField]);
    const n = await redis.incrBy(KEYS.n(day), -1);
    if (n < 0) await redis.set(KEYS.n(day), '0');
    const played = await redis.hIncrBy(userKey, 'played', -1);
    if (played < 0) await redis.hSet(userKey, { played: '0' });
  }
  await redis.hDel(KEYS.plays(day), [userId]);
  await redis.del(shareLockKey(day, userId));
  await redis.hSet(userKey, { onboarded: '0' });
  const n = await readListeners(redis, day);
  info(deps, `dev reset ok day=${day} n=${n} onair=${wasOnAir}`);
  return { status: 'reset', day, n, wasOnAir };
};
