import type { Ref } from 'react';
import type { PlayResult } from '../../shared/api';
import { formulaLine, statusNotes, takeLine } from '../lib/format';
import { useCountUp } from './hooks';
import { SignalBars } from './SignalBars';
import { SCORE_MS, SCORE_START_MS } from './timing';

type RevealProps = {
  play: PlayResult;
  poleA: string;
  poleB: string;
  now: number;
  /** Count the score up and fill the bars (fresh reveal, motion allowed). */
  animate: boolean;
  /** The score meter (the game scrolls it into view on a fresh reveal). */
  meterRef?: Ref<HTMLDivElement>;
  onNext: () => void;
};

/** Score strip + take line + live/final note under the radio (design §6.4). */
export const Reveal = ({ play, poleA, poleB, now, animate, meterRef, onNext }: RevealProps) => {
  const shown = useCountUp(play.points, SCORE_MS, animate, SCORE_START_MS);
  const notes = statusNotes(play, now);
  return (
    <section className="card flex flex-col gap-3" aria-live="polite">
      <div className="meter" ref={meterRef}>
        <div className="score-big" aria-label={`${play.points} points`}>
          {shown}
          <small>PTS</small>
        </div>
        <div className="flex flex-col items-end">
          <SignalBars bars={play.bars} animate={animate} flash={play.band === 'LOCKED ON'} />
          <div className="meter-band">{play.band}</div>
        </div>
      </div>
      <p className="formula">{formulaLine(play.call, play.t)}</p>
      <p className="text-[15px] font-semibold">{takeLine(play, poleA, poleB)}</p>
      <div>
        {notes.map((line, i) => (
          <p key={i} className={i === 0 ? 'font-extrabold text-sm num' : 'muted'}>
            {line}
          </p>
        ))}
      </div>
      <button type="button" className="btn small" onClick={onNext}>
        NEXT ►
      </button>
    </section>
  );
};
