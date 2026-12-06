/**
 * First-play onboarding rules (design §6.2). The flag lives in the user hash
 * (`onboarded`, set by the server on the first submit or POST /api/onboarded)
 * and in localStorage, so a returning player never sees the tutorial again.
 */
import type { InitResponse } from '../../shared/api';

export const ONBOARDED_KEY = 'hfm:onboarded';

/** True when this visit should run the contextual tutorial. */
export const isFirstPlay = (init: InitResponse, localFlag: string | null): boolean => {
  if (localFlag === '1') return false;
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
  /** The player tapped ✕ on this step's chip. */
  dismissed: boolean;
};

/** Hand animation + hint chip for the current step (only before the first drag). */
export const showStepHint = (s: HintState): boolean =>
  s.tutorial && s.step !== 'other' && !s.moved && !s.dismissed;

/** Hint chip text per step (chips sit above the dial, never over it). */
export const HINT_TEXT: Record<'take' | 'call', string> = {
  take: 'Drag the needle — or just tap the band.',
  call: "Blue pin = your take. Now drag the red needle to the CROWD's middle.",
};
