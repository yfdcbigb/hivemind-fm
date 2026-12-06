/** 5 signal-strength bars (design §3.3: bars = ceil(points / 20)). */
export const SignalBars = ({ bars }: { bars: number }) => (
  <span className="bars" role="img" aria-label={`${bars} of 5 signal bars`}>
    {[0, 1, 2, 3, 4].map((i) => (
      <i key={i} className={i < bars ? 'on' : undefined} style={{ height: `${8 + i * 4}px` }} />
    ))}
  </span>
);
