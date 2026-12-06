/**
 * In-memory fake of the Redis subset in `RedisLike` (strings, hashes, zsets).
 * Test-only; expirations are recorded but never enforced.
 */
import type { RedisLike } from '../core/types.ts';

type ZEntry = { member: string; score: number };
type SetOpts = { nx?: boolean; xx?: boolean; expiration?: Date };
type ZRangeOpts = {
  by: 'score' | 'lex' | 'rank';
  reverse?: boolean;
  limit?: { offset: number; count: number };
};

export class FakeRedis implements RedisLike {
  readonly strings = new Map<string, string>();
  readonly hashes = new Map<string, Map<string, string>>();
  readonly zsets = new Map<string, ZEntry[]>();
  readonly expirations = new Map<string, number>();

  private hash(key: string): Map<string, string> {
    let h = this.hashes.get(key);
    if (!h) {
      h = new Map();
      this.hashes.set(key, h);
    }
    return h;
  }

  private exists(key: string): boolean {
    return this.strings.has(key) || this.hashes.has(key) || this.zsets.has(key);
  }

  async get(key: string): Promise<string | undefined> {
    return this.strings.get(key);
  }

  async set(key: string, value: string, options?: SetOpts): Promise<string> {
    const has = this.strings.has(key);
    if (options?.nx && has) return '';
    if (options?.xx && !has) return '';
    this.strings.set(key, value);
    if (options?.expiration) this.expirations.set(key, options.expiration.getTime());
    return 'OK';
  }

  async del(...keys: string[]): Promise<void> {
    for (const k of keys) {
      this.strings.delete(k);
      this.hashes.delete(k);
      this.zsets.delete(k);
    }
  }

  async incrBy(key: string, value: number): Promise<number> {
    const next = Number(this.strings.get(key) ?? '0') + value;
    this.strings.set(key, String(next));
    return next;
  }

  async expire(key: string, seconds: number): Promise<void> {
    if (this.exists(key)) this.expirations.set(key, Date.now() + seconds * 1000);
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    return this.hashes.get(key)?.get(field);
  }

  async hSet(key: string, fieldValues: { [field: string]: string }): Promise<number> {
    const h = this.hash(key);
    let added = 0;
    for (const [f, v] of Object.entries(fieldValues)) {
      if (!h.has(f)) added++;
      h.set(f, v);
    }
    return added;
  }

  async hSetNX(key: string, field: string, value: string): Promise<number> {
    const h = this.hash(key);
    if (h.has(field)) return 0;
    h.set(field, value);
    return 1;
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? []);
  }

  /** Test-only helper (not in RedisLike; the game never deletes hash fields). */
  async hDel(key: string, fields: string[]): Promise<number> {
    const h = this.hashes.get(key);
    if (!h) return 0;
    let removed = 0;
    for (const f of fields) if (h.delete(f)) removed++;
    return removed;
  }

  async hIncrBy(key: string, field: string, value: number): Promise<number> {
    const h = this.hash(key);
    const next = Number(h.get(field) ?? '0') + value;
    h.set(field, String(next));
    return next;
  }

  async zAdd(key: string, ...members: ZEntry[]): Promise<number> {
    const z = this.zsets.get(key) ?? [];
    let added = 0;
    for (const m of members) {
      const existing = z.find((e) => e.member === m.member);
      if (existing) existing.score = m.score;
      else {
        z.push({ ...m });
        added++;
      }
    }
    z.sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));
    this.zsets.set(key, z);
    return added;
  }

  async zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOpts
  ): Promise<{ member: string; score: number }[]> {
    const z = [...(this.zsets.get(key) ?? [])];
    let out: ZEntry[];
    if (options?.by === 'score') {
      const lo = Number(start);
      const hi = Number(stop);
      out = z.filter((e) => e.score >= lo && e.score <= hi);
      if (options.reverse) out.reverse();
    } else {
      if (options?.reverse) z.reverse();
      const s = Number(start);
      const e = Number(stop);
      const end = e < 0 ? z.length + e : e;
      out = z.slice(s, end + 1);
    }
    if (options?.limit) {
      out = out.slice(options.limit.offset, options.limit.offset + options.limit.count);
    }
    return out.map((e) => ({ member: e.member, score: e.score }));
  }

  async zRemRangeByScore(key: string, min: number, max: number): Promise<number> {
    const z = this.zsets.get(key) ?? [];
    const keep = z.filter((e) => e.score < min || e.score > max);
    this.zsets.set(key, keep);
    return z.length - keep.length;
  }
}
