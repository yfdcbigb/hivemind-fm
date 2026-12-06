/** Shared setup for server tests: fake Redis + fake IO + a settable clock. */
import { dayStartMs } from '../../shared/day.ts';
import type { Deps } from '../core/types.ts';
import { FakeIO } from './fake-io.ts';
import { FakeRedis } from './fake-redis.ts';

export type Harness = Deps & {
  redis: FakeRedis;
  io: FakeIO;
  /** Move the clock to `hour` UTC on broadcast day N. */
  at: (day: number, hour?: number, minute?: number) => void;
};

export const harness = (day = 1, hour = 12): Harness => {
  let nowMs = dayStartMs(day) + hour * 3_600_000;
  const h: Harness = {
    redis: new FakeRedis(),
    io: new FakeIO(),
    now: () => nowMs,
    log: () => {},
    at: (d, hr = 12, min = 0) => {
      nowMs = dayStartMs(d) + hr * 3_600_000 + min * 60_000;
    },
  };
  return h;
};
