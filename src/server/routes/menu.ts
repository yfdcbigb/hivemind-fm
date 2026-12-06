import { Hono } from 'hono';
import type { MenuItemRequest, UiResponse } from '@devvit/web/shared';
import { broadcastNo, dayNumber } from '../../shared/day';
import { formatFm } from '../../shared/scoring';
import { closeDay, ensureDay, errorText } from '../core/days';
import { realDeps } from '../core/deps';
import { dayForPost, readBroadcastNo, readFirstDay } from '../core/store';

export const menu = new Hono();

// ---------- Hivemind FM mod tools (design §8) ----------

/** Create today's broadcast post + pinned comment if missing (idempotent). */
menu.post('/post-today', async (c) => {
  const deps = realDeps();
  const day = dayNumber(deps.now());
  try {
    const r = await ensureDay(deps, day);
    const no = await readBroadcastNo(deps.redis, day);
    if (r.status === 'busy') {
      return c.json<UiResponse>({ showToast: `Broadcast #${no} is being created — try again in a minute` });
    }
    const verb = r.status === 'exists' ? 'already on air' : 'posted';
    const pinned = r.commentId ? '' : ' (pinned comment failed — retry later)';
    return c.json<UiResponse>({
      showToast: { text: `Broadcast #${no} ${verb}${pinned}`, appearance: 'success' },
      ...(r.permalink ? { navigateTo: r.permalink } : {}),
    });
  } catch (error) {
    console.error('[hfm] post-today failed', error);
    return c.json<UiResponse>({ showToast: `Post today failed: ${errorText(error)}` });
  }
});

/** Opens the queue form (fields validated by parseQueuedBroadcast). */
menu.post('/queue-broadcast', async (c) => {
  const deps = realDeps();
  const nextDay = dayNumber(deps.now()) + 1;
  // The form talks in broadcast numbers (#1 = first broadcast of this install).
  const nextNo = broadcastNo(nextDay, await readFirstDay(deps.redis));
  return c.json<UiResponse>({
    showForm: {
      name: 'queueBroadcast',
      form: {
        title: 'Queue a broadcast',
        description: 'Overrides the bundled topic for that day (no redeploy).',
        acceptLabel: 'Queue',
        fields: [
          { type: 'number', name: 'day', label: 'Broadcast #', defaultValue: nextNo, required: true },
          { type: 'string', name: 'subject', label: 'Subject (≤ 40 chars)', required: true },
          { type: 'string', name: 'poleA', label: 'Pole A, left / 88.0 (≤ 18 chars)', required: true },
          { type: 'string', name: 'poleB', label: 'Pole B, right / 108.0 (≤ 18 chars)', required: true },
          { type: 'number', name: 'priorMean', label: 'House guess: lean % toward pole B (0–100)', defaultValue: 50, required: true },
          { type: 'number', name: 'priorSd', label: 'House spread % (12–28)', defaultValue: 22, required: true },
          { type: 'string', name: 'question', label: 'Question (optional, default "A or b?")' },
        ],
      },
    },
  });
});

/** Post menu: close this post's day now (freeze T_final, rescore, FINAL reply). */
menu.post('/close-day', async (c) => {
  const deps = realDeps();
  try {
    const req = await c.req.json<MenuItemRequest>();
    const day = await dayForPost(deps.redis, req.targetId);
    if (day === null) {
      return c.json<UiResponse>({ showToast: 'This post is not a Hivemind FM broadcast' });
    }
    const r = await closeDay(deps, day, { force: true });
    const no = await readBroadcastNo(deps.redis, day);
    if (r.status === 'closed' || r.status === 'already') {
      const verb = r.status === 'closed' ? `Closed #${no}` : `#${no} was already closed`;
      return c.json<UiResponse>({
        showToast: {
          text: `${verb}: crowd ${formatFm(r.tFinal)} FM, ${r.nFinal} listeners${r.status === 'closed' ? `, ${r.rescored} rescored` : ''}`,
          appearance: 'success',
        },
      });
    }
    return c.json<UiResponse>({ showToast: `Close #${no}: ${r.status}` });
  } catch (error) {
    console.error('[hfm] close-day failed', error);
    return c.json<UiResponse>({ showToast: `Close day failed: ${errorText(error)}` });
  }
});
