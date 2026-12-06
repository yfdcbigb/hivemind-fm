import { showToast } from '@devvit/web/client';

/** showToast that never throws (e.g. outside the Reddit host during local checks). */
export const toast = (text: string): void => {
  try {
    showToast(text);
  } catch (err) {
    console.warn('[hfm] toast failed', text, err);
  }
};
