/** Wires the real Devvit Redis + Reddit IO into the game core. */
import { context, redis } from '@devvit/web/server';
import { DAY_MS } from '../../shared/day.ts';
import { redditIO } from './reddit-io.ts';
import type { Deps, Viewer } from './types.ts';

/**
 * Time travel for the dev subreddit (design §9.3): HFM_DAY_OFFSET=2 shifts
 * the server clock forward two days. Unset in production.
 */
export const dayOffsetMs = (): number => {
  const raw = process.env['HFM_DAY_OFFSET'];
  const days = raw ? Number(raw) : 0;
  return Number.isFinite(days) ? days * DAY_MS : 0;
};

export const realDeps = (): Deps => ({
  redis,
  io: redditIO,
  now: () => Date.now() + dayOffsetMs(),
});

export const currentViewer = (): Viewer => ({
  userId: context.userId,
  username: context.username,
  subredditName: context.subredditName,
});
