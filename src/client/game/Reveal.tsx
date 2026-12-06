import type { PlayResult } from '../../shared/api';
import { bandLabel } from '../../shared/copy';
import { contrarianLine, formulaLine, rangeLine, revealTopLine, statusNotes } from '../lib/format';
import { useCountUp } from './hooks';
import { SignalBars } from './SignalBars';
import { SCORE_MS, SCORE_START_MS } from './timing';

type TopLineProps = {
  play: PlayResult;
  /** Count the score up (fresh reveal, motion allowed). */
  animate: boolean;
};

/**
 * V3-B #7: the ONE result line in the station card, `Off by 4.1 MHz · 18 pts so far`.
 * The score sits in a box: dashed (with a gentle pulse, off for reduced motion)
 * while it is provisional, solid once final (#2).
 */
export const RevealTopLine = ({ play, animate }: TopLineProps) => {
  const top = revealTopLine(play);
  const shown = useCountUp(play.points, SCORE_MS, animate, SCORE_START_MS);
  return (
    <p className="lead topline num">
      {top.lead} ·{' '}
      <span className="nowrap">
        <span
          className={`score-box${top.provisional ? ' provisional' : ''}`}
          title={top.provisional ? 'Provisional: moves with the crowd until 00:00 UTC' : undefined}
        >
          {shown}
        </span>{' '}
        {top.suffix}
      </span>
    </p>
  );
};

type RevealProps = {
  play: PlayResult;
  poleA: string;
  poleB: string;
  now: number;
  /** Fill the signal bars (fresh reveal, motion allowed). */
  animate: boolean;
  onNext: () => void;
};

/**
 * Score card under the radio (design §6.4, V3-B #7): the plain score label
 * (`Close`) with the signal bars, the formula (small), the likely range while
 * live, the contrarian line (#6) and the live/final note. The score number
 * itself is only in the top line.
 */
export const Reveal = ({ play, poleA, poleB, now, animate, onNext }: RevealProps) => {
  const notes = statusNotes(play, now);
  const pct = contrarianLine(play, poleA, poleB);
  const range = rangeLine(play);
  return (
    <section className="card flex flex-col gap-2" aria-live="polite">
      <div className="meter">
        <div className="flex flex-col">
          <div className="meter-band">{bandLabel(play.band)}</div>
          <div className="meter-flavour">{play.band}</div>
        </div>
        <SignalBars bars={play.bars} animate={animate} flash={play.band === 'LOCKED ON'} />
      </div>
      <p className="formula">{formulaLine(play.call, play.t)}</p>
      {range && <p className="range num">{range}</p>}
      {pct && <p className="text-[15px] font-semibold">{pct}</p>}
      <div>
        {notes.map((line, i) => (
          <p key={i} className={i === 0 ? 'font-extrabold text-sm num' : 'muted'}>
            {line}
          </p>
        ))}
      </div>
      <button type="button" className="btn small" onClick={onNext}>
        NEXT: POST YOUR RESULT ↓
      </button>
    </section>
  );
};
