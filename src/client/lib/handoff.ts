/**
 * Splash → game handoff of the /api/init response through sessionStorage
 * (design §2 step 1). Pure encode/decode; the storage access lives in callers.
 */
import type { InitResponse } from '../../shared/api.ts';

export const HANDOFF_KEY = 'hfm:init';
/** Older handoffs are ignored and the game fetches /api/init itself. */
export const HANDOFF_MAX_AGE_MS = 60_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

/** Minimal shape check for a JSON value that claims to be an InitResponse. */
export const isInitResponse = (v: unknown): v is InitResponse =>
  isRecord(v) &&
  v['type'] === 'init' &&
  typeof v['postId'] === 'string' &&
  typeof v['currentDay'] === 'number' &&
  typeof v['mode'] === 'string' &&
  typeof v['listeners'] === 'number';

export const encodeHandoff = (data: InitResponse, nowMs: number): string =>
  JSON.stringify({ at: nowMs, data });

/**
 * Returns the stored init if it parses, is fresh, and belongs to `postId`
 * (when the post id is known); otherwise null.
 */
export const decodeHandoff = (
  raw: string | null,
  postId: string | undefined,
  nowMs: number,
  maxAgeMs: number = HANDOFF_MAX_AGE_MS
): InitResponse | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const at = parsed['at'];
  const data = parsed['data'];
  if (typeof at !== 'number') return null;
  const age = nowMs - at;
  if (age > maxAgeMs || age < -5_000) return null;
  if (!isInitResponse(data)) return null;
  if (postId && data.postId !== postId) return null;
  return data;
};
