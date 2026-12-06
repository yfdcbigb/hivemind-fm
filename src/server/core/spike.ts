/**
 * Platform-assumption spike helpers (see ../docs/platform-spike.md).
 * Temporary: remove once A2/A3/A5 are confirmed on playtest.
 */
import { redis } from '@devvit/web/server';

export const SPIKE_KEYS = {
  cronCount: 'hfm:spike:cron',
  cronLast: 'hfm:spike:cron:last',
  lastRun: 'hfm:spike:last',
  lastPinned: 'hfm:spike:pinned:last',
  pinnedForPost: (postId: string) => `hfm:spike:pinned:${postId}`,
  ping: 'hfm:spike:ping',
} as const;

export const spikeLog = (...args: unknown[]) => {
  console.log('[spike]', ...args);
};

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Records the pinned app comment for a spike post so /api/spike/reply can find it. */
export const savePinnedComment = async (postId: string, commentId: string) => {
  await redis.set(SPIKE_KEYS.pinnedForPost(postId), commentId);
  await redis.set(SPIKE_KEYS.lastPinned, commentId);
};

export const getPinnedComment = async (
  postId: string | undefined
): Promise<string | undefined> => {
  if (postId) {
    const forPost = await redis.get(SPIKE_KEYS.pinnedForPost(postId));
    if (forPost) return forPost;
  }
  return await redis.get(SPIKE_KEYS.lastPinned);
};
