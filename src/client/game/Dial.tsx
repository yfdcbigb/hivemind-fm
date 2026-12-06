import { useRef, useState } from 'react';
import { DIAL_W, posFromClientX, ticks, valueForKey, xOf } from '../lib/dial';

export type DialMode = 'take' | 'call' | 'reveal' | 'static';

type DialProps = {
  mode: DialMode;
  take: number;
  call: number;
  /** Crowd target T (reveal only). */
  t: number | null;
  /** When true the crowd marker sits at T; before that it waits at the call (sweep). */
  sweep?: boolean;
  /** Listener pins (every real take) while n < 20. */
  pins?: readonly number[] | null;
  /** Called with the new grid value while dragging / on keys. */
  onChange?: ((p: number) => void) | undefined;
  ariaLabel: string;
  valueText: string;
};

const H = 108;
const BAND_Y = 80;
const TICKS = ticks();

const translate = (p: number) => ({ transform: `translateX(${xOf(p)}px)` });

/**
 * The FM band 88.0–108.0 as an SVG slider (design §6.3). Pointer drag or tap
 * anywhere on it; arrows ±0.1 MHz, Shift/PageUp/PageDown ±1.0, Home/End.
 * `touch-action: none` is applied only while the dial is interactive.
 */
export const Dial = ({
  mode,
  take,
  call,
  t,
  sweep = false,
  pins = null,
  onChange,
  ariaLabel,
  valueText,
}: DialProps) => {
  const ref = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);
  const interactive = (mode === 'take' || mode === 'call') && onChange !== undefined;
  const value = mode === 'take' ? take : call;

  const valueAt = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect();
    return r ? posFromClientX(clientX, r.left, r.width) : value;
  };

  const showTakePin = mode !== 'take' && mode !== 'static';
  const showCallNeedle = mode === 'call' || mode === 'reveal';
  const crowdAt = t === null ? null : sweep ? t : call;

  return (
    <svg
      ref={ref}
      className={`dial${interactive ? ' interactive' : ''}`}
      viewBox={`0 0 ${DIAL_W} ${H}`}
      role={interactive ? 'slider' : 'img'}
      aria-label={ariaLabel}
      aria-valuemin={interactive ? 0 : undefined}
      aria-valuemax={interactive ? 200 : undefined}
      aria-valuenow={interactive ? value : undefined}
      aria-valuetext={valueText}
      tabIndex={interactive ? 0 : -1}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        onChange(valueAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!interactive || !dragging) return;
        onChange(valueAt(e.clientX));
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={(e) => {
        if (!interactive) return;
        const next = valueForKey(value, e.key, e.shiftKey);
        if (next === null) return;
        e.preventDefault();
        onChange(next);
      }}
    >
      {/* band + ticks */}
      <line x1={xOf(0)} x2={xOf(200)} y1={BAND_Y} y2={BAND_Y} stroke="var(--ink)" strokeWidth={3} strokeLinecap="round" />
      <line x1={xOf(0)} x2={xOf(30)} y1={BAND_Y + 3} y2={BAND_Y + 3} stroke="var(--poleA)" strokeWidth={4} />
      <line x1={xOf(170)} x2={xOf(200)} y1={BAND_Y + 3} y2={BAND_Y + 3} stroke="var(--poleB)" strokeWidth={4} />
      {TICKS.map((tk) => (
        <g key={tk.p}>
          <line
            x1={xOf(tk.p)}
            x2={xOf(tk.p)}
            y1={BAND_Y}
            y2={BAND_Y - (tk.major ? 14 : 8)}
            stroke="var(--ink)"
            strokeWidth={tk.major ? 2 : 1.5}
          />
          {tk.label && (
            <text x={xOf(tk.p)} y={BAND_Y + 20} textAnchor="middle" fontSize={12} fontWeight={800} fill="var(--ink)">
              {tk.label}
            </text>
          )}
        </g>
      ))}

      {/* listener pins (small crowds) */}
      {pins?.map((p, i) => (
        <circle key={`${p}-${i}`} cx={xOf(p)} cy={BAND_Y + 7} r={3} fill="var(--ink)" opacity={0.45} />
      ))}

      {/* crowd marker T (amber) */}
      {crowdAt !== null && t !== null && (
        <g className="marker" style={translate(crowdAt)}>
          <line x1={0} x2={0} y1={14} y2={BAND_Y + 4} stroke="var(--ink)" strokeWidth={6} />
          <line x1={0} x2={0} y1={14} y2={BAND_Y + 4} stroke="var(--signal)" strokeWidth={3} />
          <text x={0} y={10} textAnchor="middle" fontSize={11} fontWeight={900} fill="var(--ink)">
            CROWD
          </text>
        </g>
      )}

      {/* your take (blue pin) */}
      {showTakePin && (
        <g className="marker instant" style={translate(take)}>
          <line x1={0} x2={0} y1={38} y2={BAND_Y} stroke="var(--take)" strokeWidth={2} />
          <circle className="pin-stamp" cx={0} cy={38} r={7} fill="var(--take)" stroke="var(--ink)" strokeWidth={2} />
          <text x={0} y={26} textAnchor="middle" fontSize={11} fontWeight={900} fill="var(--take)">
            YOU
          </text>
        </g>
      )}

      {/* the needle: blue while choosing your take, red for the crowd call */}
      {(mode === 'take' || mode === 'static') && (
        <g className="marker instant" style={translate(take)}>
          <line x1={0} x2={0} y1={44} y2={BAND_Y + 6} stroke="var(--ink)" strokeWidth={6} strokeLinecap="round" />
          <line x1={0} x2={0} y1={44} y2={BAND_Y + 6} stroke="var(--take)" strokeWidth={3} strokeLinecap="round" />
          <circle cx={0} cy={44} r={8} fill="var(--take)" stroke="var(--ink)" strokeWidth={2} />
        </g>
      )}
      {showCallNeedle && (
        <g className="marker instant" style={translate(call)}>
          <line x1={0} x2={0} y1={50} y2={BAND_Y + 6} stroke="var(--ink)" strokeWidth={6} strokeLinecap="round" />
          <line x1={0} x2={0} y1={50} y2={BAND_Y + 6} stroke="var(--needle)" strokeWidth={3} strokeLinecap="round" />
          <circle cx={0} cy={50} r={8} fill="var(--needle)" stroke="var(--ink)" strokeWidth={2} />
        </g>
      )}

      {/* invisible full-height hit area so taps anywhere on the band count */}
      <rect x={0} y={0} width={DIAL_W} height={H} fill="transparent" />
    </svg>
  );
};
