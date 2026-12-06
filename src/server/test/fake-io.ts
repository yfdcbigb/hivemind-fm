/** Test double for RedditIO: records every call, failures are switchable. */
import type { CreatedComment, CreatedPost, PinnedComment, RedditIO } from '../core/types.ts';

export type IoCall =
  | { kind: 'post'; title: string; day: number; id: string }
  | { kind: 'pinned'; parentId: string; text: string; id: string }
  | { kind: 'app'; parentId: string; text: string; id: string }
  | { kind: 'user'; parentId: string; text: string; id: string }
  | { kind: 'subscribe' };

export class FakeIO implements RedditIO {
  readonly calls: IoCall[] = [];
  failPinned = false;
  failUser = false;
  failApp = false;
  failSubscribe = false;
  /** Usernames that count as moderators of every subreddit (dev reset guard). */
  moderators = new Set<string>();
  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq.toString(36)}`;
  }

  async submitBroadcastPost(opts: { title: string; day: number }): Promise<CreatedPost> {
    const id = this.nextId('t3');
    this.calls.push({ kind: 'post', title: opts.title, day: opts.day, id });
    return { id, permalink: `https://www.reddit.com/r/test/comments/${id.slice(3)}/` };
  }

  async postPinnedComment(parentId: string, text: string): Promise<PinnedComment> {
    if (this.failPinned) throw new Error('pinned failed');
    const id = this.nextId('t1');
    this.calls.push({ kind: 'pinned', parentId, text, id });
    return { id, permalink: `https://www.reddit.com/c/${id}`, stickied: true };
  }

  async replyAsApp(parentId: string, text: string): Promise<CreatedComment> {
    if (this.failApp) throw new Error('app reply failed');
    const id = this.nextId('t1');
    this.calls.push({ kind: 'app', parentId, text, id });
    return { id, permalink: `https://www.reddit.com/c/${id}` };
  }

  async replyAsUser(parentId: string, text: string): Promise<CreatedComment> {
    if (this.failUser) throw new Error('USER scope not granted');
    const id = this.nextId('t1');
    this.calls.push({ kind: 'user', parentId, text, id });
    return { id, permalink: `https://www.reddit.com/c/${id}` };
  }

  async subscribeToCurrentSubreddit(): Promise<void> {
    if (this.failSubscribe) throw new Error('SUBSCRIBE_TO_SUBREDDIT not granted');
    this.calls.push({ kind: 'subscribe' });
  }

  async isModerator(_subredditName: string, username: string): Promise<boolean> {
    return this.moderators.has(username);
  }

  count(kind: IoCall['kind']): number {
    return this.calls.filter((c) => c.kind === kind).length;
  }
}
