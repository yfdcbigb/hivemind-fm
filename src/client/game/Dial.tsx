import { useRef, useState } from 'react';
import { DIAL_W, posFromClientX, ticks, valueForKey, xOf } from '../lib/dial';
import { type DialLabel, LABEL_FONT, LANES_BELOW, MARKER_STYLE, dialLabels } from '../lib/labels';

export type DialMode = 'take' | 'call' | 'reveal' | 'static';

type DialProps = {
  mode: DialMode;
  take: number;
  call: number;
  /** Crowd target T (reveal only). */
  t: number | null;
  /** Real players behind T: the CROWD pill reads EST. while n < 20 (V3-A). */
  n?: number | null;
  /** When true the crowd marker sits at T; before that it waits at the call (sweep). */
  sweep?: boolean;
  /** Listener pins (every real take) while n < 20. */
  pins?: readonly number[] | null;
  /** Pointing hand on the needle (take: slides along the band; call: presses on the needle). */
  hint?: boolean;
  /** The needle wiggles until it is first moved (M2-C: "there is something to drag"). */
  wiggle?: boolean;
  /** Called with the new grid value while dragging / on keys. */
  onChange?: ((p: number) => void) | undefined;
  /** Pointer drag starts / ends (the static bed plays while dragging the call). */
  onDragStart?: (() => void) | undefined;
  onDragEnd?: (() => void) | undefined;
  ariaLabel: string;
  valueText: string;
};

// ---- vertical geometry (SVG units; the viewBox is DIAL_W wide) ----
const PILL_H = 13;
const LANE_H = 16;
/** CROWD pill lane above the band. */
const ABOVE_TOP = 2;
const NUM_Y = 29;
const BAND_Y = 46;
/** Lanes below the band: the near lane (index LANES_BELOW − 1) first. */
const BELOW_TOP = BAND_Y + 16;
const H = BELOW_TOP + LANES_BELOW * LANE_H + 1;
const TICKS = ticks();

const pillTop = (l: DialLabel): number =>
  l.region === 'above' ? ABOVE_TOP : BELOW_TOP + (LANES_BELOW - 1 - l.lane) * LANE_H;

/** Where a marker's pole meets its label (flags run alongside the pill). */
const poleEnd = (l: DialLabel): number => {
  const top = pillTop(l);
  if (l.region === 'above') return l.anchor === 'middle' ? top + PILL_H : top;
  return l.anchor === 'middle' ? top : top + PILL_H;
};

const shift = (x: number) => ({ transform: `translateX(${x}px)` });

type NeedleProps = { y1: number; y2: number; color: string; width?: number; dashed?: boolean };

/**
 * A needle: ink outline under a coloured line, drawn at x = 0 (the group is
 * translated). `dashed` adds a cream dashed stripe (the GUESS needle, V3-B #5).
 */
const Needle = ({ y1, y2, color, width = 3, dashed = false }: NeedleProps) => (
  <>
    <line x1={0} x2={0} y1={y1} y2={y2} stroke="var(--ink)" strokeWidth={width + 3} strokeLinecap="round" />
    <line x1={0} x2={0} y1={y1} y2={y2} stroke={color} strokeWidth={width} strokeLinecap="round" />
    {dashed && <line x1={0} x2={0} y1={y1} y2={y2} stroke="var(--face)" strokeWidth={1.2} strokeDasharray="2 3" />}
  </>
);

/** Round blue pin head on the band (YOU). */
const RoundHead = ({ y }: { y: number }) => (
  <circle className="pin-stamp" cx={0} cy={y} r={6} fill={MARKER_STYLE.take.color} stroke="var(--ink)" strokeWidth={2} />
);

/** Red diamond head on the band (GUESS). */
const DiamondHead = ({ y }: { y: number }) => (
  <path d={`M0 ${y - 7}L7 ${y}L0 ${y + 7}L-7 ${y}Z`} fill={MARKER_STYLE.call.color} stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" />
);

/** Label pill relative to its pole (x = 0). */
const Pill = ({ l }: { l: DialLabel }) => {
  if (l.text === null) return null;
  const top = pillTop(l);
  const c = MARKER_STYLE[l.kind];
  return (
    <g>
      <rect
        x={l.left - l.x}
        y={top}
        width={l.right - l.left}
        height={PILL_H}
        rx={c.pillRx}
        fill={c.color}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />
      <text
        x={(l.left + l.right) / 2 - l.x}
        y={top + PILL_H - 3}
        textAnchor="middle"
        fontSize={LABEL_FONT}
        fill={c.text}
      >
        {l.text}
      </text>
    </g>
  );
};

/** Pointing hand for the first-touch hint (fingertip at 0,0). */
const Hand = ({ press = false }: { press?: boolean }) => (
  <g className={press ? 'hand press' : 'hand'}>
    <path
      d="M-2 0v-0a2.6 2.6 0 0 1 5.2 0v8.5h2.6a3 3 0 0 1 3 3v5a6.5 6.5 0 0 1-6.5 6.5h-1.6a6.5 6.5 0 0 1-5.8-3.6l-3.6-6.4a2.2 2.2 0 0 1 3.7-2.3l3 3.2z"
      transform="translate(0 2)"
      fill="var(--face)"
      stroke="var(--ink)"
      strokeWidth={2}
      strokeLinejoin="round"
    />
  </g>
);

/**
 * The FM band 88.0–108.0 as an SVG slider (design §6.3, §6.4). Pointer drag or
 * tap anywhere on it; arrows ±0.1 MHz, Shift/PageUp/PageDown ±1.0, Home/End.
 * `touch-action: none` is applied only while the dial is interactive.
 *
 * Markers: CROWD (amber) hangs above the band; GUESS (red) and YOU (blue)
 * hang below it. Step 1 shows only the blue needle with its YOU pill; while
 * guessing, the GUESS pill rides on the red needle above the band. YOU is a
 * round pin with a solid needle, GUESS a diamond with a dashed needle (V3-B
 * #5, readable without colour). Label lanes and sides come from `dialLabels`.
 */
export const Dial = ({
  mode,
  take,
  call,
  t,
  n = null,
  sweep = false,
  pins = null,
  hint = false,
  wiggle = false,
  onChange,
  onDragStart,
  onDragEnd,
  ariaLabel,
  valueText,
}: DialProps) => {
  const ref = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);
  const interactive = (mode === 'take' || mode === 'call') && onChange !== undefined;
  const value = mode === 'take' ? take : call;

  const endDrag = () => {
    if (!dragging) return;
    setDragging(false);
    onDragEnd?.();
  };

  const valueAt = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect();
    return r ? posFromClientX(clientX, r.left, r.width) : value;
  };

  const labels = dialLabels(mode, take, call, t, n);
  const label = (kind: DialLabel['kind']): DialLabel | undefined => labels.find((l) => l.kind === kind);
  const crowdLabel = label('crowd');
  const callLabel = label('call');
  const callPill = labels.find((l) => l.kind === 'call' && l.region === 'above');
  const takeLabel = label('take');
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
        onDragStart?.();
        onChange(valueAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!interactive || !dragging) return;
        onChange(valueAt(e.clientX));
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={(e) => {
        if (!interactive) return;
        const next = valueForKey(value, e.key, e.shiftKey);
        if (next === null) return;
        e.preventDefault();
        onChange(next);
      }}
    >
      {/* scale: numbers, ticks, band, pole colour strips */}
      {TICKS.map((tk) => (
        <g key={tk.p}>
          <line
            x1={xOf(tk.p)}
            x2={xOf(tk.p)}
            y1={BAND_Y}
            y2={BAND_Y - (tk.major ? 12 : 7)}
            stroke="var(--ink)"
            strokeWidth={tk.major ? 2 : 1.5}
          />
        </g>
      ))}
      <line x1={xOf(0)} x2={xOf(200)} y1={BAND_Y} y2={BAND_Y} stroke="var(--ink)" strokeWidth={3} strokeLinecap="round" />
      <line x1={xOf(0)} x2={xOf(30)} y1={BAND_Y + 4} y2={BAND_Y + 4} stroke="var(--poleA)" strokeWidth={4} />
      <line x1={xOf(170)} x2={xOf(200)} y1={BAND_Y + 4} y2={BAND_Y + 4} stroke="var(--poleB)" strokeWidth={4} />

      {/* listener pins (small crowds) */}
      {pins?.map((p, i) => (
        <circle key={`${p}-${i}`} cx={xOf(p)} cy={BAND_Y + 10} r={2.5} fill="var(--ink)" opacity={0.5} />
      ))}

      {/* crowd marker T (amber), sweeps from the call to T on reveal */}
      {crowdAt !== null && crowdLabel && (
        <g className="marker" style={shift(xOf(crowdAt))}>
          <Needle y1={poleEnd(crowdLabel)} y2={BAND_Y + 2} color="var(--signal)" />
          <Pill l={crowdLabel} />
        </g>
      )}

      {/* your take (blue round pin), placed after step 1 */}
      {takeLabel && mode !== 'take' && (
        <g className="marker instant" style={shift(xOf(take))}>
          <Needle y1={BAND_Y} y2={poleEnd(takeLabel)} color={MARKER_STYLE.take.color} width={2} />
          <RoundHead y={BAND_Y} />
          <Pill l={takeLabel} />
        </g>
      )}

      {/* step 1: only the blue YOU needle (no red marker yet); static: a plain needle */}
      {(mode === 'take' || mode === 'static') && (
        <g className="marker instant" style={shift(xOf(take))}>
          <g className={wiggle && mode === 'take' ? 'wiggle' : undefined}>
            {mode === 'take' && takeLabel ? (
              <>
                <Needle y1={poleEnd(takeLabel)} y2={H - 4} color={MARKER_STYLE.take.color} />
                <circle cx={0} cy={BAND_Y} r={6} fill={MARKER_STYLE.take.color} stroke="var(--ink)" strokeWidth={2} />
                <Pill l={takeLabel} />
              </>
            ) : (
              <Needle y1={3} y2={H - 4} color="var(--needle)" />
            )}
          </g>
          {hint && (
            <g transform={`translate(0 ${BAND_Y + 12})`}>
              <Hand />
            </g>
          )}
        </g>
      )}
      {mode === 'call' && callPill && (
        <g className="marker instant" style={shift(xOf(call))}>
          <g className={wiggle ? 'wiggle' : undefined}>
            <Needle y1={poleEnd(callPill)} y2={BELOW_TOP + PILL_H} color={MARKER_STYLE.call.color} dashed />
            <DiamondHead y={BAND_Y} />
            <Pill l={callPill} />
            {/* on the needle, just under the band, pressing on it (the start is ≥ 4 MHz from YOU) */}
            {hint && (
              <g transform={`translate(0 ${BAND_Y + 6})`}>
                <Hand press />
              </g>
            )}
          </g>
        </g>
      )}
      {mode === 'reveal' && callLabel && (
        <g className="marker instant" style={shift(xOf(call))}>
          <Needle y1={BAND_Y - 16} y2={poleEnd(callLabel)} color={MARKER_STYLE.call.color} dashed />
          <DiamondHead y={BAND_Y} />
          <Pill l={callLabel} />
        </g>
      )}

      {/* scale numbers are printed on the dial glass, in front of the needles */}
      {TICKS.filter((tk) => tk.label).map((tk) => (
        <text key={tk.p} className="glass" x={xOf(tk.p)} y={NUM_Y} textAnchor="middle" fontSize={10} fill="var(--ink)">
          {tk.label}
        </text>
      ))}

      {/* invisible full-height hit area so taps anywhere on the band count */}
      <rect x={0} y={0} width={DIAL_W} height={H} fill="transparent" />
    </svg>
  );
};
