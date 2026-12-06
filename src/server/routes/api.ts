import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import type {
  ErrorResponse,
  InitResponse,
  LogbookResponse,
  PlayResult,
  ShareResponse,
  SubscribeResponse,
} from '../../shared/api';
import { errorText } from '../core/days';
import { currentViewer, realDeps } from '../core/deps';
import {
  type Fail,
  getInit,
  getLogbook,
  getSignal,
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
      { status: 'error', message: `Initialization failed: ${errorText(error)}` },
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
    return c.json<ErrorResponse>({ status: 'error', message: errorText(error) }, 500);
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
    return c.json<ErrorResponse>({ status: 'error', message: errorText(error) }, 500);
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
    return c.json<ErrorResponse>({ status: 'error', message: errorText(error) }, 500);
  }
});

/** Last 7 broadcasts + yesterday's top tuners. */
api.get('/logbook', async (c) => {
  try {
    return c.json<LogbookResponse>(await getLogbook(realDeps(), currentViewer()));
  } catch (error) {
    console.error('[hfm] logbook failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: errorText(error) }, 500);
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
    return c.json<ErrorResponse>({ status: 'error', message: errorText(error) }, 500);
  }
});
