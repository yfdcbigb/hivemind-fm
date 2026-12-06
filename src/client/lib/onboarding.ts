/**
 * First-play onboarding rules (design §6.2). The flag lives in the user hash
 * (`onboarded`, set by the server on the first submit or POST /api/onboarded).
 * M2-C: the server flag is authoritative (no localStorage copy), so the dev
 * "reset my play" menu item can bring the tutorial back.
 */
import type { InitResponse } from '../../shared/api';

/** True when this visit should run the contextual tutorial. */
export const isFirstPlay = (init: InitResponse): boolean => {
  if (init.mode !== 'onair' && init.mode !== 'replay') return false;
  if (!init.user || init.user.onboarded) return false;
  return init.play === null;
};

export type HintStep = 'take' | 'call' | 'other';

export type HintState = {
  tutorial: boolean;
  step: HintStep;
  /** The needle for this step has been moved at least once. */
  moved: boolean;
};

/**
 * Pointing hand on the needle: step 1 in the tutorial only; step 2 for
 * everyone until the red needle has been moved (M2-C: players thought there
 * was nothing to drag). The words live in the step subline, not in a chip.
 */
export const showHand = (s: HintState): boolean =>
  !s.moved && (s.step === 'call' || (s.step === 'take' && s.tutorial));
