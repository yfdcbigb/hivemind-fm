import type { PlayResult } from '../../shared/api';
import { formulaLine, statusNotes, takeLine } from '../lib/format';
import { useCountUp } from './hooks';
import { SignalBars } from './SignalBars';

type RevealProps = {
  play: PlayResult;
  poleA: string;
  poleB: string;
  now: number;
  /** Count the score up (fresh reveal, motion allowed). */
  animate: boolean;
  onNext: () => void;
};

/** Score strip + take line + live/final note under the radio (design §6.4). */
export const Reveal = ({ play, poleA, poleB, now, animate, onNext }: RevealProps) => {
  const shown = useCountUp(play.points, 600, animate);
  const notes = statusNotes(play, now);
  return (
    <section className="card" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <div className="score-big" aria-label={`${play.points} points`}>
          {shown}
        </div>
        <div className="text-right">
          <SignalBars bars={play.bars} />
          <div className="font-black text-sm mt-1">{play.band}</div>
        </div>
      </div>
      <p className="formula mt-2">{formulaLine(play.call, play.t)}</p>
      <p className="mt-2 text-[15px]">{takeLine(play, poleA, poleB)}</p>
      <div className="mt-2">
        {notes.map((line, i) => (
          <p key={i} className={i === 0 ? 'font-extrabold text-sm' : 'muted'}>
            {line}
          </p>
        ))}
      </div>
      <button type="button" className="btn small mt-3" onClick={onNext}>
        NEXT ►
      </button>
    </section>
  );
};
