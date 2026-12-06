import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';

export const forms = new Hono();

// Target form from design §8; implemented in a later milestone.
forms.post('/queue-broadcast-submit', (c) =>
  c.json<UiResponse>({ showToast: 'Queue a broadcast: not implemented yet' }, 200)
);
