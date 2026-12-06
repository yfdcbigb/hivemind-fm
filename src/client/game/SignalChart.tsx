import { useId } from 'react';
import type { HistBin } from '../../shared/scoring';
import { BIN_W, DIAL_W, binX, xOf } from '../lib/dial';
import { chartHeights } from '../lib/format';
import { BARS_START_MS, BAR_STAGGER_MS } from './timing';

type SignalChartProps = {
  bins: readonly HistBin[];
  t: number;
  /** Bars rise with a stagger (off for reduced motion / revisits). */
  animate: boolean;
};

const H = 70;
const BASE = 68;
const MAX_BAR = 60;


/**
 * CROWD SIGNAL histogram (design §6.4): 20 bins of 1 MHz aligned with the
 * dial below. Real takes are solid amber; the house estimate is hatched and
 * stacked on top.
 */
export const SignalChart = ({ bins, t, animate }: SignalChartProps) => {
  const hatchId = `hatch${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const heights = chartHeights(bins, MAX_BAR);
  return (
    <svg className="chart" viewBox={`0 0 ${DIAL_W} ${H}`} role="img" aria-label="Crowd signal histogram">
      <defs>
        <pattern id={hatchId} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
          <rect width={6} height={6} fill="var(--face)" />
          <line x1={0} y1={0} x2={0} y2={6} stroke="var(--house)" strokeWidth={2.5} />
        </pattern>
      </defs>
      {heights.map((h, i) => {
        const x = binX(i) + 1;
        const w = BIN_W - 2;
        return (
          <g
            key={i}
            className={animate ? 'bar' : undefined}
            style={animate ? { animationDelay: `${BARS_START_MS + i * BAR_STAGGER_MS}ms` } : undefined}
          >
            {h.house > 0.5 && (
              <rect
                x={x}
                y={BASE - h.real - h.house}
                width={w}
                height={h.house}
                fill={`url(#${hatchId})`}
                stroke="var(--ink)"
                strokeWidth={1}
              />
            )}
            {h.real > 0 && (
              <rect
                x={x}
                y={BASE - h.real}
                width={w}
                height={h.real}
                fill="var(--signal)"
                stroke="var(--ink)"
                strokeWidth={1.5}
              />
            )}
          </g>
        );
      })}
      <line x1={xOf(0)} x2={xOf(200)} y1={BASE} y2={BASE} stroke="var(--ink)" strokeWidth={2} />
      <line x1={xOf(t)} x2={xOf(t)} y1={2} y2={BASE} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 3" />
    </svg>
  );
};
