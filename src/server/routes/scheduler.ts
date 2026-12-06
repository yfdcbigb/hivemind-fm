import { Hono } from 'hono';
import type { TaskResponse } from '@devvit/web/server';
import { redis } from '@devvit/web/server';
import { SPIKE_KEYS, spikeLog } from '../core/spike';
import { errorText, runDailyJobs } from '../core/days';
import { realDeps } from '../core/deps';

export const scheduler = new Hono();

const readTask = async (req: { json: () => Promise<unknown> }): Promise<string> => {
  try {
    const task: unknown = await req.json();
    if (typeof task === 'object' && task !== null && 'name' in task) {
      return String(task.name);
    }
  } catch {
    // Body is optional for our handlers.
  }
  return 'unknown';
};

const daily = async (source: string) => {
  try {
    const r = await runDailyJobs(realDeps());
    console.log(`[hfm] ${source}`, JSON.stringify(r));
  } catch (error) {
    console.error(`[hfm] ${source} FAILED`, errorText(error));
  }
};

/**
 * Catch-up cron: ensureDay(today) + closeDay(yesterday), both idempotent.
 * Every 30 min (devvit.json). A3 was confirmed on playtest (UTC, fires for the
 * unpublished app); the cheap spike log line + counter stay for
 * GET /api/spike/status.
 */
scheduler.post('/ensure', async (c) => {
  const now = new Date().toISOString();
  const name = await readTask(c.req);
  spikeLog(`ensure cron fired ${now}`, `task=${name}`);
  const count = await redis.incrBy(SPIKE_KEYS.cronCount, 1);
  await redis.set(SPIKE_KEYS.cronLast, now);
  spikeLog('ensure cron count', count);
  await daily('ensure');
  return c.json<TaskResponse>({}, 200);
});

/** 00:00 UTC: closeDay(N−1), then ensureDay(N). */
scheduler.post('/daily-broadcast', async (c) => {
  const name = await readTask(c.req);
  console.log(`[hfm] daily-broadcast fired ${new Date().toISOString()} task=${name}`);
  await daily('daily-broadcast');
  return c.json<TaskResponse>({}, 200);
});
