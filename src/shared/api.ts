export type InitResponse = {
  type: 'init';
  postId: string;
  username: string;
};

export type ErrorResponse = {
  status: 'error';
  message: string;
};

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
