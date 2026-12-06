import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { dayNumber } from '../../shared/day';
import { ensureDay, errorText } from '../core/days';
import { realDeps } from '../core/deps';
import { readBroadcastNo } from '../core/store';

export const triggers = new Hono();

/** On install: create today's broadcast (same idempotent path as the crons). */
triggers.post('/on-app-install', async (c) => {
  const deps = realDeps();
  const day = dayNumber(deps.now());
  try {
    const input = await c.req.json<OnAppInstallRequest>();
    const r = await ensureDay(deps, day);
    const post = r.status === 'busy' ? 'busy' : r.postId;
    const no = await readBroadcastNo(deps.redis, day);
    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Broadcast #${no} in r/${context.subredditName}: ${r.status} ${post} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error('[hfm] on-app-install failed', error);
    return c.json<TriggerResponse>(
      { status: 'error', message: `ensureDay(${day}) failed: ${errorText(error)}` },
      400
    );
  }
});
