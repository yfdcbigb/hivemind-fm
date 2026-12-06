import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { isT1 } from '@devvit/web/shared';
import type {
  ErrorResponse,
  InitResponse,
  LogbookResponse,
  OnboardedResponse,
  PlayResult,
  ShareResponse,
  SubscribeResponse,
  SpikeRedisCheck,
  SpikeReplyResponse,
  SpikeStatusResponse,
  SpikeSubscribeResponse,
} from '../../shared/api';
import {
  SPIKE_KEYS,
  errorMessage,
  getPinnedComment,
  spikeLog,
} from '../core/spike';
import { currentViewer, realDeps } from '../core/deps';
import {
  type Fail,
  getInit,
  getLogbook,
  getSignal,
  markOnboarded,
  sharePlay,
  submitPlay,
  subscribeUser,
} from '../core/game';

export const api = new Hono();

api.get('/init', async (c) => {
  const { postId } = context;
  if (!postId) {
    console.error('API Init Error: postId not found in devvit context');
    return c.json<ErrorResponse>(
      { status: 'error', message: 'postId is required but missing from context' },
      400
    );
  }
  try {
    return c.json<InitResponse>(await getInit(realDeps(), currentViewer(), postId));
  } catch (error) {
    console.error(`API Init Error for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: `Initialization failed: ${errorMessage(error)}` },
      500
    );
  }
});

const failure = (f: Fail): ErrorResponse =>
  f.code === 401
    ? { status: 'error', message: f.message, mode: 'loggedOut' }
    : { status: 'error', message: f.message };

const readJson = async (req: { json: () => Promise<unknown> }): Promise<unknown> => {
  try {
    return await req.json();
  } catch {
    return null;
  }
};

/** Two-phase play: body { take, call } → PlayResult (one play per user per day). */
api.post('/submit', async (c) => {
  try {
    const body = await readJson(c.req);
    const r = await submitPlay(realDeps(), currentViewer(), context.postId, body);
    return r.ok
      ? c.json<PlayResult>(r.value)
      : c.json<ErrorResponse>(failure(r), r.code);
  } catch (error) {
    console.error('[hfm] submit failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/** Latest PlayResult for this user and post (404 if not played). */
api.get('/signal', async (c) => {
  try {
    const r = await getSignal(realDeps(), currentViewer(), context.postId);
    return r.ok
      ? c.json<PlayResult>(r.value)
      : c.json<ErrorResponse>(failure(r), r.code);
  } catch (error) {
    console.error('[hfm] signal failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/** Reply under the pinned comment: runAs USER, app-account fallback. */
api.post('/share', async (c) => {
  try {
    const body = await readJson(c.req);
    const r = await sharePlay(realDeps(), currentViewer(), context.postId, body);
    return r.ok
      ? c.json<ShareResponse>(r.value)
      : c.json<ErrorResponse>(failure(r), r.code);
  } catch (error) {
    console.error('[hfm] share failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/** Last 7 broadcasts + yesterday's top tuners. */
api.get('/logbook', async (c) => {
  try {
    return c.json<LogbookResponse>(await getLogbook(realDeps(), currentViewer()));
  } catch (error) {
    console.error('[hfm] logbook failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/** First-play onboarding done (§6.2): sets `onboarded` in the user hash. */
api.post('/onboarded', async (c) => {
  try {
    const r = await markOnboarded(realDeps(), currentViewer());
    return r.ok
      ? c.json<OnboardedResponse>(r.value)
      : c.json<ErrorResponse>(failure(r), r.code);
  } catch (error) {
    console.error('[hfm] onboarded failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/** JOIN r/<current subreddit> as the user (§6.5); ok:false → client shows VISIT. */
api.post('/subscribe', async (c) => {
  try {
    const r = await subscribeUser(realDeps(), currentViewer());
    return r.ok
      ? c.json<SubscribeResponse>(r.value)
      : c.json<ErrorResponse>(failure(r), r.code);
  } catch (error) {
    console.error('[hfm] subscribe failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorMessage(error) }, 500);
  }
});

/**
 * Spike (A2): reply under the pinned app comment as the requesting user
 * (runAs USER), falling back to the app account with structured text only.
 */
api.post('/spike/reply', async (c) => {
  const { postId, userId } = context;
  if (!userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Log in to reply' },
      401
    );
  }

  const parent = await getPinnedComment(postId);
  if (!isT1(parent)) {
    spikeLog('reply: no pinned comment found', { postId, parent });
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'No pinned spike comment; run the "spike test" menu first',
      },
      404
    );
  }

  const username = (await reddit.getCurrentUsername()) ?? 'unknown';
  const at = new Date().toISOString();
  spikeLog('reply start', { postId, userId, username, parent });

  let userError: string;
  try {
    const comment = await reddit.submitComment({
      id: parent,
      text: `[spike] u/${username} tuned in at ${at} (posted as user)`,
      runAs: 'USER',
    });
    spikeLog('reply path=USER ok', comment.id, comment.authorName);
    return c.json<SpikeReplyResponse>({
      type: 'spike-reply',
      mode: 'user',
      parentCommentId: parent,
      commentId: comment.id,
      permalink: comment.permalink,
      userError: null,
    });
  } catch (error) {
    userError = errorMessage(error);
    spikeLog('reply path=USER FAILED, falling back to APP', userError);
  }

  try {
    const comment = await reddit.submitComment({
      id: parent,
      text: `u/${username} tuned in at ${at} (posted by the app for you)`,
      runAs: 'APP',
    });
    spikeLog('reply path=APP ok', comment.id, comment.authorName);
    return c.json<SpikeReplyResponse>({
      type: 'spike-reply',
      mode: 'app',
      parentCommentId: parent,
      commentId: comment.id,
      permalink: comment.permalink,
      userError,
    });
  } catch (error) {
    spikeLog('reply path=APP FAILED', errorMessage(error));
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: `USER: ${userError}; APP: ${errorMessage(error)}`,
      },
      500
    );
  }
});

/** Spike (A7): subscribe the requesting user to the current subreddit. */
api.post('/spike/subscribe', async (c) => {
  if (!context.userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Log in to subscribe' },
      401
    );
  }
  try {
    await reddit.subscribeToCurrentSubreddit();
    spikeLog('subscribeToCurrentSubreddit ok', context.userId);
    return c.json<SpikeSubscribeResponse>({
      type: 'spike-subscribe',
      ok: true,
      error: null,
    });
  } catch (error) {
    spikeLog('subscribeToCurrentSubreddit FAILED', errorMessage(error));
    return c.json<SpikeSubscribeResponse>({
      type: 'spike-subscribe',
      ok: false,
      error: errorMessage(error),
    });
  }
});

/** Spike (A3/A9): cron counter + a Redis write/read round trip. */
api.get('/spike/status', async (c) => {
  const started = Date.now();
  const token = `${started}-${Math.random().toString(36).slice(2)}`;
  let redisCheck: SpikeRedisCheck;
  try {
    await redis.set(SPIKE_KEYS.ping, token, {
      expiration: new Date(started + 60_000),
    });
    const readBack = await redis.get(SPIKE_KEYS.ping);
    redisCheck = {
      ok: readBack === token,
      roundTripMs: Date.now() - started,
      error: readBack === token ? null : `read back ${String(readBack)}`,
    };
  } catch (error) {
    redisCheck = {
      ok: false,
      roundTripMs: Date.now() - started,
      error: errorMessage(error),
    };
  }

  const [cronCount, cronLast, lastRun] = await Promise.all([
    redis.get(SPIKE_KEYS.cronCount),
    redis.get(SPIKE_KEYS.cronLast),
    redis.get(SPIKE_KEYS.lastRun),
  ]);
  spikeLog('status', { cronCount, cronLast, redis: redisCheck });

  return c.json<SpikeStatusResponse>({
    type: 'spike-status',
    cronCount: cronCount ? parseInt(cronCount, 10) : 0,
    cronLastFiredAt: cronLast ?? null,
    redis: redisCheck,
    lastSpikeRun: lastRun ?? null,
  });
});
