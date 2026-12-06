/**
 * Dependency types for the game core. Core modules import only these types,
 * never `@devvit/web/server`, so they can run under `node --test` with fakes.
 */
import type { RedisClient } from '@devvit/web/server';

/** The subset of Devvit Redis the game uses (see platform-spike A9: no lists/sets). */
export type RedisLike = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'incrBy'
  | 'expire'
  | 'hGet'
  | 'hSet'
  | 'hSetNX'
  | 'hGetAll'
  | 'hDel'
  | 'hIncrBy'
  | 'zAdd'
  | 'zRange'
  | 'zRemRangeByScore'
>;

export type CreatedPost = { id: string; permalink: string };
export type CreatedComment = { id: string; permalink: string };
export type PinnedComment = CreatedComment & { stickied: boolean };

/**
 * Every Reddit API call the game makes (design risk 6). The real
 * implementation is `reddit-io.ts`; tests pass a fake.
 */
export type RedditIO = {
  /** Custom post (splash entry) as the app account. */
  submitBroadcastPost(opts: {
    title: string;
    day: number;
  }): Promise<CreatedPost>;
  /** App-account comment on a post, distinguished + stickied if possible. */
  postPinnedComment(postId: string, text: string): Promise<PinnedComment>;
  /** Reply under a comment as the app account. */
  replyAsApp(parentId: string, text: string): Promise<CreatedComment>;
  /** Reply under a comment as the requesting user (runAs USER). */
  replyAsUser(parentId: string, text: string): Promise<CreatedComment>;
  /** Subscribe the requesting user to the installed subreddit (runs as USER). */
  subscribeToCurrentSubreddit(): Promise<void>;
  /** Is `username` a moderator of `subredditName`? (dev reset guard, C1) */
  isModerator(subredditName: string, username: string): Promise<boolean>;
};

export type Deps = {
  redis: RedisLike;
  io: RedditIO;
  /** Current time in ms (server applies the HFM_DAY_OFFSET time-travel flag). */
  now: () => number;
  log?: (...args: unknown[]) => void;
};

/** Identity from the Devvit request context; the client never sends it. */
export type Viewer = {
  userId: string | undefined;
  username: string | undefined;
  /** Subreddit the app is installed in (context.subredditName), e.g. `HivemindFM`. */
  subredditName?: string | undefined;
};
