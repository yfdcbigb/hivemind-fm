import { Hono } from 'hono';
import type { TaskRequest, TaskResponse } from '@devvit/web/server';
import { redis } from '@devvit/web/server';
import { SPIKE_KEYS, spikeLog } from '../core/spike';

export const scheduler = new Hono();

/**
 * Spike (A3): cron is temporarily every 5 min in devvit.json.
 * TODO(platform-spike): revert cron to every 30 min and call ensureDay/closeDay.
 */
scheduler.post('/ensure', async (c) => {
  const now = new Date().toISOString();
  const task = await c.req.json<TaskRequest>();
  spikeLog(`ensure cron fired ${now}`, `task=${task.name}`);
  const count = await redis.incrBy(SPIKE_KEYS.cronCount, 1);
  await redis.set(SPIKE_KEYS.cronLast, now);
  spikeLog('ensure cron count', count);
  return c.json<TaskResponse>({}, 200);
});

scheduler.post('/daily-broadcast', async (c) => {
  const task = await c.req.json<TaskRequest>();
  spikeLog(
    `daily-broadcast cron fired ${new Date().toISOString()}`,
    `task=${task.name}`
  );
  return c.json<TaskResponse>({}, 200);
});
