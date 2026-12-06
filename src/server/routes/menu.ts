import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit, redis } from '@devvit/web/server';
import { createPost } from '../core/post';
import {
  SPIKE_KEYS,
  errorMessage,
  savePinnedComment,
  spikeLog,
} from '../core/spike';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createPost();

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

type SpikeRun = {
  at: string;
  postId: string | null;
  postUrl: string | null;
  commentId: string | null;
  distinguished: boolean;
  stickied: boolean | null;
  distinguishedBy: string | null;
  errors: string[];
};

/**
 * Platform spike (A5/A6): create a custom post, add an app-account comment,
 * distinguish + sticky it, and report which steps worked.
 */
menu.post('/spike-test', async (c) => {
  const run: SpikeRun = {
    at: new Date().toISOString(),
    postId: null,
    postUrl: null,
    commentId: null,
    distinguished: false,
    stickied: null,
    distinguishedBy: null,
    errors: [],
  };
  spikeLog('menu spike-test start', {
    subreddit: context.subredditName,
    userId: context.userId,
  });

  try {
    const post = await createPost(`📻 Hivemind FM spike test ${run.at}`);
    run.postId = post.id;
    run.postUrl = `https://www.reddit.com${post.permalink}`;
    spikeLog('submitCustomPost ok', post.id, run.postUrl);

    try {
      const comment = await reddit.submitComment({
        id: post.id,
        text: '📻 BROADCAST spike thread. Reply to this comment (the game share button does it for you).',
      });
      run.commentId = comment.id;
      spikeLog('submitComment (APP) ok', comment.id, comment.authorName);
      await savePinnedComment(post.id, comment.id);

      try {
        await comment.distinguish(true);
        run.distinguished = true;
        spikeLog('comment.distinguish(true) resolved');
      } catch (error) {
        run.errors.push(`distinguish: ${errorMessage(error)}`);
        spikeLog('comment.distinguish(true) FAILED', errorMessage(error));
      }

      try {
        const fresh = await reddit.getCommentById(comment.id);
        run.stickied = fresh.stickied;
        run.distinguishedBy = fresh.distinguishedBy ?? null;
        spikeLog('re-read comment', {
          stickied: fresh.stickied,
          distinguishedBy: fresh.distinguishedBy,
        });
      } catch (error) {
        run.errors.push(`getCommentById: ${errorMessage(error)}`);
        spikeLog('getCommentById FAILED', errorMessage(error));
      }
    } catch (error) {
      run.errors.push(`submitComment: ${errorMessage(error)}`);
      spikeLog('submitComment (APP) FAILED', errorMessage(error));
    }
  } catch (error) {
    run.errors.push(`submitCustomPost: ${errorMessage(error)}`);
    spikeLog('submitCustomPost FAILED', errorMessage(error));
  }

  await redis.set(SPIKE_KEYS.lastRun, JSON.stringify(run));
  spikeLog('menu spike-test done', JSON.stringify(run));

  const mark = (ok: boolean | null) => (ok ? 'ok' : 'FAIL');
  const summary = `post ${mark(run.postId !== null)} · comment ${mark(run.commentId !== null)} · sticky ${mark(run.stickied)}`;
  return c.json<UiResponse>(
    {
      showToast: {
        text: run.postUrl
          ? `Spike: ${summary} — ${run.postUrl}`
          : `Spike failed: ${run.errors.join('; ')}`,
        appearance: run.errors.length === 0 ? 'success' : 'neutral',
      },
    },
    200
  );
});

// Design-target menu items (devvit.json). Implemented in later milestones.
const notYet = (label: string) =>
  ({ showToast: `${label}: not implemented yet` }) satisfies UiResponse;

menu.post('/post-today', (c) => c.json<UiResponse>(notYet('Post today'), 200));

menu.post('/queue-broadcast', (c) =>
  c.json<UiResponse>(notYet('Queue a broadcast'), 200)
);

menu.post('/close-day', (c) => c.json<UiResponse>(notYet('Close day'), 200));
