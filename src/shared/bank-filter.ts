/**
 * Automatic content filter for the broadcast bank (design §4.2 step 2), applied
 * to every bundled entry by a unit test and usable for generated candidates.
 *
 * Rules:
 * - lengths: subject ≤ 40, poles ≤ 18 (§4.1). One documented exception:
 *   "Avoiding the problem" (20 chars), which §4.1 itself names as the longest
 *   pole that must fit;
 * - not trivially one-sided: 20 ≤ priorMean ≤ 80 and 12 ≤ priorSd ≤ 28;
 * - topic blocklist from §4.2 plus Reddit/Snoo branding (§5.1: never Snoo,
 *   karma or upvote art; the game must not be about Reddit itself);
 * - no near-duplicates: normalised-subject token Jaccard ≤ 0.5.
 */
import type { Broadcast } from './broadcasts.ts';

export const FILTER = {
  subjectMax: 40,
  poleMax: 18,
  meanMin: 20,
  meanMax: 80,
  sdMin: 12,
  sdMax: 28,
  jaccardMax: 0.5,
} as const;

/** Poles allowed above `poleMax` (they were measured to fit at 360 px). */
export const LONG_POLE_EXCEPTIONS: readonly string[] = ['Avoiding the problem'];

/** §4.2 blocklist, verbatim. */
export const TOPIC_BLOCKLIST =
  /(politic|elect|vote|president|god|church|relig|abort|gun|vaccin|race|gender|trans|drug|weed|alcohol|beer|wine|suicide|death|war|israel|palestin|ukrain|russia|trump|biden|covid|diet|weight)/i;

/** Reddit-branded or meta topics (§5.1). */
export const REDDIT_BLOCKLIST = /(reddit|snoo|karma|upvote|downvote|subreddit|\br\/|\bu\/)/i;

/**
 * Harmless idioms that would trip the substring blocklist. They are removed
 * before matching: "Declaration of war" is hyperbole about a text message.
 */
export const SAFE_IDIOMS: readonly RegExp[] = [/declaration of war/gi];

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'of', 'on', 'in', 'to', 'for', 'with', 'as', 'at', 'your', 'you', 'and', 'or', 'instead', 'when', 'than',
]);

/** Lower-cased word tokens of a subject without stopwords. */
export const subjectTokens = (subject: string): Set<string> =>
  new Set(
    subject
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 1 && !STOPWORDS.has(t))
  );

export const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
};

const stripIdioms = (text: string): string =>
  SAFE_IDIOMS.reduce((acc, re) => acc.replace(re, ' '), text);

/** Text that the topic filters look at: subject, question and both poles. */
const filterText = (b: Broadcast): string => stripIdioms(`${b.subject} | ${b.question} | ${b.poleA} | ${b.poleB}`);

/** Problems with one entry on its own (empty = passes). */
export const entryProblems = (b: Broadcast): string[] => {
  const out: string[] = [];
  if (b.subject.length > FILTER.subjectMax) out.push(`subject > ${FILTER.subjectMax} chars`);
  for (const pole of [b.poleA, b.poleB]) {
    if (pole.length > FILTER.poleMax && !LONG_POLE_EXCEPTIONS.includes(pole))
      out.push(`pole "${pole}" > ${FILTER.poleMax} chars`);
  }
  if (!(b.priorMean >= FILTER.meanMin && b.priorMean <= FILTER.meanMax))
    out.push(`priorMean ${b.priorMean} outside ${FILTER.meanMin}..${FILTER.meanMax}`);
  if (!(b.priorSd >= FILTER.sdMin && b.priorSd <= FILTER.sdMax))
    out.push(`priorSd ${b.priorSd} outside ${FILTER.sdMin}..${FILTER.sdMax}`);
  const text = filterText(b);
  const topic = TOPIC_BLOCKLIST.exec(text);
  if (topic) out.push(`blocked topic "${topic[0]}"`);
  const meta = REDDIT_BLOCKLIST.exec(text);
  if (meta) out.push(`Reddit-themed "${meta[0]}"`);
  return out;
};

/** Pairs of entries whose subjects are near-duplicates. */
export const duplicatePairs = (entries: readonly Broadcast[]): [string, string, number][] => {
  const toks = entries.map((b) => subjectTokens(b.subject));
  const out: [string, string, number][] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      const ta = toks[i];
      const tb = toks[j];
      if (!a || !b || !ta || !tb) continue;
      const s = jaccard(ta, tb);
      if (s > FILTER.jaccardMax) out.push([a.id, b.id, s]);
    }
  }
  return out;
};
