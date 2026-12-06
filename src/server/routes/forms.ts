import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { parseQueuedBroadcast } from '../../shared/broadcasts';
import { broadcastNo, dayFromNo, dayNumber } from '../../shared/day';
import { errorText, queueBroadcast } from '../core/days';
import { realDeps } from '../core/deps';
import { readFirstDay } from '../core/store';

export const forms = new Hono();

/** Mod form "Queue a broadcast" → zset hfm:queue (score = day). */
forms.post('/queue-broadcast-submit', async (c) => {
  const deps = realDeps();
  try {
    const raw: unknown = await c.req.json();
    const values: Record<string, unknown> =
      typeof raw === 'object' && raw !== null ? { ...raw } : {};
    // The form's "Broadcast #" is the player-facing number; the queue is keyed by internal day.
    const currentDay = dayNumber(deps.now());
    const firstDay = await readFirstDay(deps.redis);
    const no = Number(values['day']);
    if (Number.isInteger(no) && no >= 1) values['day'] = dayFromNo(no, firstDay, currentDay);
    const parsed = parseQueuedBroadcast(values, currentDay, Date.now().toString(36));
    if (!parsed.ok) {
      return c.json<UiResponse>({ showToast: `Not queued: ${parsed.error}` });
    }
    await queueBroadcast(deps.redis, parsed.day, parsed.broadcast);
    return c.json<UiResponse>({
      showToast: {
        text: `Queued for #${broadcastNo(parsed.day, firstDay)}: ${parsed.broadcast.subject}`,
        appearance: 'success',
      },
    });
  } catch (error) {
    console.error('[hfm] queue form failed', error);
    return c.json<UiResponse>({ showToast: `Queue failed: ${errorText(error)}` });
  }
});
