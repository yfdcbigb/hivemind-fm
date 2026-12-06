import { SIGNAL_BAR_STEP_MS, SIGNAL_FILL_MS } from './timing';

type SignalBarsProps = {
  bars: number;
  /** Fill bar by bar after the score count-up (fresh reveal). */
  animate?: boolean;
  /** LOCKED ON: all five bars flash once (§5.5). */
  flash?: boolean;
};

const delays = (i: number, animate: boolean, flash: boolean): string | undefined => {
  if (!animate) return undefined;
  const fill = SIGNAL_FILL_MS + i * SIGNAL_BAR_STEP_MS;
  const flashAt = SIGNAL_FILL_MS + 5 * SIGNAL_BAR_STEP_MS;
  return flash ? `${fill}ms, ${flashAt}ms` : `${fill}ms`;
};

/** 5 signal-strength bars (design §3.3: bars = ceil(points / 20)). */
export const SignalBars = ({ bars, animate = false, flash = false }: SignalBarsProps) => (
  <span
    className={`bars${animate ? ' fill' : ''}${animate && flash ? ' flash' : ''}`}
    role="img"
    aria-label={`${bars} of 5 signal bars`}
  >
    {[0, 1, 2, 3, 4].map((i) => {
      const delay = delays(i, animate, flash);
      return (
        <i
          key={i}
          className={i < bars ? 'on' : undefined}
          style={{ height: `${8 + i * 4}px`, ...(delay ? { animationDelay: delay } : {}) }}
        />
      );
    })}
  </span>
);
