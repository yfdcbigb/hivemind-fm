/**
 * Broadcast bank (design §4.1) and the pure part of pickBroadcast(N) (§4.3).
 * The Redis reads (queue, used) happen on the server; see server/core/days.ts.
 */
import bankJson from './broadcasts.json' with { type: 'json' };

export type Broadcast = {
  id: string;
  theme: string;
  subject: string;
  question: string;
  poleA: string;
  poleB: string;
  /** Lean % toward pole B, 0..100. */
  priorMean: number;
  /** Spread in %, 12..28. */
  priorSd: number;
};

export type ScheduledBroadcast = Broadcast & { day: number };

export type BroadcastBank = {
  scheduled: ScheduledBroadcast[];
  reserve: Broadcast[];
};

export const BANK: BroadcastBank = bankJson;

export const LIMITS = {
  subject: 40,
  /**
   * Design §4.1: poles ≤ 18 chars (C1: the one 20-char pole, "Avoiding the
   * problem", became "Pure avoidance", so bank, queue form and filter agree).
   */
  pole: 18,
  question: 80,
  priorSdMin: 12,
  priorSdMax: 28,
  priorMeanMin: 0,
  priorMeanMax: 100,
} as const;

/** Re-airing is allowed once a broadcast last aired at least this many days ago. */
export const RERUN_GAP_DAYS = 30;

/** `${poleA} or ${poleB}?` with the second pole lower-cased at the start. */
export const defaultQuestion = (poleA: string, poleB: string): string =>
  `${poleA} or ${poleB.charAt(0).toLowerCase()}${poleB.slice(1)}?`;

/** `📻 HIVEMIND FM #3 — Pineapple on pizza: Crime or Delicacy?` */
export const broadcastTitle = (
  day: number,
  b: Broadcast,
  rerun = false
): string =>
  `📻 HIVEMIND FM #${day} — ${rerun ? 'RERUN · ' : ''}${b.subject}: ${b.poleA} or ${b.poleB}?`;

export const allBankBroadcasts = (bank: BroadcastBank = BANK): Broadcast[] => [
  ...bank.scheduled,
  ...bank.reserve,
];

export const findInBank = (
  id: string,
  bank: BroadcastBank = BANK
): Broadcast | undefined => allBankBroadcasts(bank).find((b) => b.id === id);

/** Returns a list of problems with an entry (empty = valid). */
export const validateBroadcast = (b: Broadcast): string[] => {
  const errors: string[] = [];
  if (!b.id) errors.push('id is required');
  if (!b.subject.trim()) errors.push('subject is required');
  if (b.subject.length > LIMITS.subject)
    errors.push(`subject is longer than ${LIMITS.subject} chars`);
  if (!b.poleA.trim() || !b.poleB.trim()) errors.push('both poles are required');
  if (b.poleA.length > LIMITS.pole || b.poleB.length > LIMITS.pole)
    errors.push(`poles must be ≤ ${LIMITS.pole} chars`);
  if (b.question.length > LIMITS.question)
    errors.push(`question is longer than ${LIMITS.question} chars`);
  if (
    !Number.isFinite(b.priorMean) ||
    b.priorMean < LIMITS.priorMeanMin ||
    b.priorMean > LIMITS.priorMeanMax
  )
    errors.push('priorMean must be 0..100');
  if (
    !Number.isFinite(b.priorSd) ||
    b.priorSd < LIMITS.priorSdMin ||
    b.priorSd > LIMITS.priorSdMax
  )
    errors.push(`priorSd must be ${LIMITS.priorSdMin}..${LIMITS.priorSdMax}`);
  return errors;
};

const asString = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const asNumber = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return Number.NaN;
};

export type ParsedQueued =
  | { ok: true; day: number; broadcast: Broadcast }
  | { ok: false; error: string };

/**
 * Validates the mod "queue a broadcast" form values.
 * Expected fields: day, subject, poleA, poleB, priorMean, priorSd, question?, theme?
 */
export const parseQueuedBroadcast = (
  values: Record<string, unknown>,
  currentDay: number,
  idSuffix: string
): ParsedQueued => {
  const day = asNumber(values['day']);
  if (!Number.isInteger(day) || day < currentDay) {
    return { ok: false, error: `day must be a whole number ≥ ${currentDay}` };
  }
  const poleA = asString(values['poleA']);
  const poleB = asString(values['poleB']);
  const broadcast: Broadcast = {
    id: `q${day}-${idSuffix}`,
    theme: asString(values['theme']) || 'queued',
    subject: asString(values['subject']),
    question: asString(values['question']) || defaultQuestion(poleA, poleB),
    poleA,
    poleB,
    priorMean: asNumber(values['priorMean']),
    priorSd: asNumber(values['priorSd']),
  };
  const errors = validateBroadcast(broadcast);
  if (errors.length > 0) return { ok: false, error: errors.join('; ') };
  return { ok: true, day, broadcast };
};

/** Parses a Broadcast from JSON (queue members, day hashes). Null if malformed. */
export const parseBroadcastJson = (json: string | undefined): Broadcast | null => {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const o: Record<string, unknown> = { ...raw };
  const b: Broadcast = {
    id: asString(o['id']),
    theme: asString(o['theme']),
    subject: asString(o['subject']),
    question: asString(o['question']),
    poleA: asString(o['poleA']),
    poleB: asString(o['poleB']),
    priorMean: asNumber(o['priorMean']),
    priorSd: asNumber(o['priorSd']),
  };
  if (!b.id || !b.subject || !b.poleA || !b.poleB) return null;
  if (!Number.isFinite(b.priorMean) || !Number.isFinite(b.priorSd)) return null;
  return b;
};

export type BroadcastSource = 'queue' | 'scheduled' | 'reserve' | 'rerun';

export type BroadcastPick = {
  broadcast: Broadcast;
  source: BroadcastSource;
  /** For reruns: the day it last aired, if known. */
  rerunOfDay: number | null;
};

export type PickInputs = {
  /** `hfm:queue` member with score N, already parsed (null if none). */
  queued: Broadcast | null;
  /** `hfm:used`: broadcastId → day it last aired. */
  used: Record<string, number>;
};

/**
 * Resolution order for day N (§4.3):
 * 1. mod-queued entry for N; 2. bundled entry with day == N;
 * 3. next unused reserve entry; 4. rerun of the bank broadcast that aired
 * longest ago (≥ 30 days). If even that is impossible (early days, empty
 * reserve), fall back to re-airing the bank in rotation so a day is never blank.
 */
export const chooseBroadcast = (
  day: number,
  inputs: PickInputs,
  bank: BroadcastBank = BANK
): BroadcastPick => {
  if (inputs.queued) {
    return { broadcast: inputs.queued, source: 'queue', rerunOfDay: null };
  }
  const scheduled = bank.scheduled.find((b) => b.day === day);
  if (scheduled) {
    return { broadcast: scheduled, source: 'scheduled', rerunOfDay: null };
  }
  const reserve = bank.reserve.find((b) => inputs.used[b.id] === undefined);
  if (reserve) return { broadcast: reserve, source: 'reserve', rerunOfDay: null };

  let oldest: { b: Broadcast; aired: number } | null = null;
  for (const b of allBankBroadcasts(bank)) {
    const aired = inputs.used[b.id];
    if (aired === undefined || aired > day - RERUN_GAP_DAYS) continue;
    if (!oldest || aired < oldest.aired) oldest = { b, aired };
  }
  if (oldest) {
    return { broadcast: oldest.b, source: 'rerun', rerunOfDay: oldest.aired };
  }

  const all = allBankBroadcasts(bank);
  const fallback = all[(((day - 1) % all.length) + all.length) % all.length];
  if (!fallback) throw new Error('Broadcast bank is empty');
  return {
    broadcast: fallback,
    source: 'rerun',
    rerunOfDay: inputs.used[fallback.id] ?? null,
  };
};
