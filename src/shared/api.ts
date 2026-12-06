import type { PlayMode } from './day.ts';
import type { Band, FinalRank, HistBin, ScoreRange } from './scoring.ts';

// ---------- game API (design §7.3) ----------

export type BroadcastSummary = {
  id: string;
  subject: string;
  question: string;
  poleA: string;
  poleB: string;
  /** Set when this day re-airs an older broadcast. */
  rerunOfDay: number | null;
};

export type UserSummary = {
  name: string;
  /** Displayed streak (0 once broken). */
  streak: number;
  maxStreak: number;
  /** True if the player had a streak that has since broken. */
  streakLost: boolean;
  played: number;
  /** Average final score (live score used for an unclosed day); null if none yet. */
  avg: number | null;
  best: number | null;
  hits80: number;
  /** First-play onboarding done (§6.2); the client also keeps `hfm:onboarded` in localStorage. */
  onboarded: boolean;
  /** Joined the subreddit with the end-card button (hides JOIN, §6.5). */
  subscribed: boolean;
};

export type YesterdaySummary = {
  day: number;
  /** Player-facing broadcast number (#1 = first broadcast of this install). */
  no: number;
  subject: string;
  poleA: string;
  poleB: string;
  /** Null if the day hasn't been closed yet. */
  tFinal: number | null;
  n: number;
  /** Your final score, or null if you didn't play / not closed. */
  yourFinal: number | null;
  /**
   * V3-B #8: your standing among that day's final scores (on-air play on a
   * closed day only), for the "Yesterday you scored X (final), top Y%" recap.
   */
  yourRank: FinalRank | null;
  permalink: string | null;
};

export type InitMode = PlayMode | 'loggedOut' | 'notBroadcast';

export type DayStatus = 'live' | 'closed';

/** GET /api/init */
export type InitResponse = {
  type: 'init';
  postId: string;
  /** `anonymous` when logged out (kept for the spike screen). */
  username: string;
  /** Subreddit the app runs in (context.subredditName), for JOIN / VISIT r/<name>. */
  subredditName: string;
  currentDay: number;
  /** Day of this post; null when the post is not a broadcast (e.g. spike posts). */
  day: number | null;
  /** Player-facing broadcast number of this post (#1 = first broadcast of this install). */
  no: number | null;
  mode: InitMode;
  status: DayStatus | null;
  broadcast: BroadcastSummary | null;
  listeners: number;
  closesAt: number | null;
  user: UserSummary | null;
  /** Only present after the user has played this post (no peeking). */
  play: PlayResult | null;
  yesterday: YesterdaySummary | null;
};

/** POST /api/submit body. Integers 0..200 (non-integers are rounded and clamped). */
export type SubmitRequest = {
  take: number;
  call: number;
};

export type PlayStatus = 'live' | 'final';

/** POST /api/submit and GET /api/signal response. */
export type PlayResult = {
  type: 'play';
  day: number;
  /** Player-facing broadcast number (#1 = first broadcast of this install). */
  no: number;
  mode: PlayMode;
  take: number;
  call: number;
  /** Crowd target T (grid units): T_live while live, T_final after close. */
  t: number;
  points: number;
  band: Band;
  bars: number;
  status: PlayStatus;
  /** Score computed at submit time (against T_live, or T_final for replays). */
  submitPoints: number;
  /** Final score after close (null while live). */
  finalPoints: number | null;
  /**
   * Likely final score range while the score is provisional (live on-air
   * play): the score if T moves by its plausible drift (scoring.liveScoreRange).
   * Null for final scores and practice replays.
   */
  range: ScoreRange | null;
  /** d = |call − T| / 10 MHz */
  offMhz: number;
  /** `100 × e^(−1.2²/8) = 84` */
  formula: string;
  /** Real takes. */
  n: number;
  /** k / (k + n) */
  houseWeight: number;
  /** 20 bins of 1 MHz each. */
  hist: HistBin[];
  /**
   * V3-B #9: 20 bins of 1 MHz with the real players' crowd guesses; null
   * while fewer than 5 real players (GUESS_LAYER_MIN_N) have played.
   */
  guesses: number[] | null;
  /** Every real take (sorted) while n < 20, else null. */
  pins: number[] | null;
  /** Share of other listeners with a lower take (ties half); null when n < 5. */
  percentile: number | null;
  streak: number;
  alreadyPlayed: boolean;
  /** Counted for streak/stats (on-air play). */
  counted: boolean;
  shared: boolean;
  closesAt: number;
};

/** POST /api/share body. */
export type ShareRequest = {
  why?: string;
};

/** POST /api/share response. */
export type ShareResponse = {
  type: 'share';
  /** `user` = posted as the player; `app` = posted by the app account for them. */
  mode: 'user' | 'app';
  commentId: string;
  permalink: string;
  /** The text that was posted. */
  text: string;
  /** Error from the runAs USER attempt when the app fallback was used. */
  userError: string | null;
};

export type LogbookEntry = {
  day: number;
  /** Player-facing broadcast number. */
  no: number;
  subject: string;
  poleA: string;
  poleB: string;
  status: DayStatus;
  tFinal: number | null;
  n: number;
  yourFinal: number | null;
  /** Your submit-time score (for a day that isn't closed yet). */
  yourLive: number | null;
  /** Your take and crowd call (grid units) if you played that day, else null (§6.7). */
  yourTake: number | null;
  yourCall: number | null;
  /** True when your play was a REPLAY (not counted). */
  yourReplay: boolean;
  permalink: string | null;
};

export type TopTuner = {
  rank: number;
  name: string;
  points: number;
};

/** GET /api/logbook */
export type LogbookResponse = {
  type: 'logbook';
  currentDay: number;
  /** Up to the last 7 broadcasts, newest first (today included if it exists). */
  entries: LogbookEntry[];
  /** Top 5 final scores of yesterday. */
  topTuners: TopTuner[];
};

/** POST /api/onboarded → the flag is stored in the user hash. */
export type OnboardedResponse = {
  type: 'onboarded';
  onboarded: true;
};

/** POST /api/subscribe */
export type SubscribeResponse = {
  type: 'subscribe';
  /** True when reddit.subscribeToCurrentSubreddit() succeeded. */
  ok: boolean;
  subredditName: string;
  /** Error text when it failed: the client falls back to VISIT r/<name>. */
  error: string | null;
};

export type ErrorResponse = {
  status: 'error';
  message: string;
  /** Set on 401 so the client can show the logged-out state. */
  mode?: 'loggedOut';
};

// ---------- platform spike (session 1; remove after playtest) ----------

/** Which account a spike reply was posted with. */
export type SpikeReplyMode = 'user' | 'app';

export type SpikeReplyResponse = {
  type: 'spike-reply';
  mode: SpikeReplyMode;
  parentCommentId: string;
  commentId: string;
  permalink: string;
  /** Error message from the runAs USER attempt, when the app fallback was used. */
  userError: string | null;
};

export type SpikeSubscribeResponse = {
  type: 'spike-subscribe';
  ok: boolean;
  error: string | null;
};

export type SpikeRedisCheck = {
  ok: boolean;
  roundTripMs: number;
  error: string | null;
};

export type SpikeStatusResponse = {
  type: 'spike-status';
  cronCount: number;
  cronLastFiredAt: string | null;
  redis: SpikeRedisCheck;
  /** JSON summary of the last "spike test" menu run, if any. */
  lastSpikeRun: string | null;
};
