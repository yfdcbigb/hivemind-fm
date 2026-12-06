/**
 * The ONLY module that calls the Reddit API for the game (design risk 6).
 * If the Devvit API drifts, fix it here.
 */
import { reddit } from '@devvit/web/server';
import { isT1, isT3 } from '@devvit/web/shared';
import type { CreatedComment, PinnedComment, RedditIO } from './types.ts';

const thingId = (id: string) => {
  if (isT1(id) || isT3(id)) return id;
  throw new Error(`Not a post/comment id: ${id}`);
};

const postId = (id: string) => {
  if (isT3(id)) return id;
  throw new Error(`Not a post id: ${id}`);
};

const absolute = (permalink: string) =>
  permalink.startsWith('http') ? permalink : `https://www.reddit.com${permalink}`;

const reply = async (
  parentId: string,
  text: string,
  runAs: 'USER' | 'APP'
): Promise<CreatedComment> => {
  const c = await reddit.submitComment({ id: thingId(parentId), text, runAs });
  return { id: c.id, permalink: absolute(c.permalink) };
};

export const redditIO: RedditIO = {
  async submitBroadcastPost({ title, day }) {
    const post = await reddit.submitCustomPost({
      title,
      entry: 'default',
      postData: { day },
    });
    return { id: post.id, permalink: absolute(post.permalink) };
  },

  async postPinnedComment(id, text): Promise<PinnedComment> {
    const comment = await reddit.submitComment({ id: postId(id), text, runAs: 'APP' });
    let stickied = false;
    try {
      await comment.distinguish(true);
      stickied = true;
    } catch (e) {
      // Fallback (platform-spike A5): keep the plain comment.
      console.log('[hfm] distinguish(true) failed', e instanceof Error ? e.message : e);
    }
    return { id: comment.id, permalink: absolute(comment.permalink), stickied };
  },

  replyAsApp: (parentId, text) => reply(parentId, text, 'APP'),
  replyAsUser: (parentId, text) => reply(parentId, text, 'USER'),

  // Runs as the user by default; needs permissions.reddit.asUser SUBSCRIBE_TO_SUBREDDIT.
  subscribeToCurrentSubreddit: () => reddit.subscribeToCurrentSubreddit(),

  // The `username` filter makes this a one-user lookup, not a full mod list.
  async isModerator(subredditName, username) {
    const mods = await reddit.getModerators({ subredditName, username, limit: 1 }).all();
    const wanted = username.toLowerCase();
    return mods.some((m) => m.username.toLowerCase() === wanted);
  },
};
