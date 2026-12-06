import { useEffect, useState } from 'react';

/** Current time, re-rendered every `intervalMs` (for countdowns). */
export const useNow = (intervalMs = 30_000): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
};

/**
 * Counts 0 → target over `durationMs` (after `delayMs`) when `animate` is
 * true; otherwise returns the target straight away (reduced motion, revisits).
 */
export const useCountUp = (target: number, durationMs: number, animate: boolean, delayMs = 0): number => {
  const [value, setValue] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!animate) return;
    let raf = 0;
    const start = performance.now() + delayMs;
    const tick = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - start) / durationMs));
      setValue(Math.round(target * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
      else setDone(true);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs, animate, delayMs]);
  return !animate || done ? target : value;
};

/** Becomes true `delayMs` after mount (or after `deps` change). */
export const useAfter = (delayMs: number): boolean => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(id);
  }, [delayMs]);
  return ready;
};
