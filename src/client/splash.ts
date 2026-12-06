/**
 * Inline splash (design §6.1). Plain TS on purpose — no React — to stay well
 * under the 60 KB gz splash budget. Fetches /api/init, renders the start card
 * and hands the response to game.html through sessionStorage.
 */
import './splash.css';

import { context, requestExpandedMode, showLoginPrompt } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';
import { knobAngle, xOf } from './lib/dial';
import { type SplashView, splashView } from './lib/format';
import { HANDOFF_KEY, encodeHandoff, isInitResponse } from './lib/handoff';
import { writeSession } from './storage';

let data: InitResponse | null = null;
let failed = false;
let view: SplashView | null = null;

const el = (id: string): HTMLElement | null => document.getElementById(id);

const setLine = (id: string, text: string | null): void => {
  const node = el(id);
  if (!node) return;
  node.textContent = text ?? '';
  node.classList.toggle('hidden', !text);
};

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One needle on the static splash dial: ink outline + coloured line. */
const mark = (p: number, kind: '' | 'take' | 'crowd', top: number): SVGElement[] =>
  ['mark-outline', `mark ${kind}`].map((cls) => {
    const line = document.createElementNS(SVG_NS, 'line');
    const x = String(xOf(p));
    line.setAttribute('class', cls);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.setAttribute('y1', String(top));
    line.setAttribute('y2', '52');
    return line;
  });

const setKnob = (p: number): void => {
  const i = document.querySelector<HTMLElement>('.knob > i');
  if (i) i.style.transform = `rotate(${knobAngle(p)}deg)`;
};

let warmed = false;

const render = (): void => {
  const lamp = el('lamp');
  const onair = el('onair');
  const retry = el('retry');

  const btn = el('btn');
  if (!data) {
    lamp?.classList.toggle('blink', !failed);
    lamp?.classList.remove('on');
    if (onair) onair.textContent = failed ? 'OFF AIR' : 'ON AIR';
    setLine('header', failed ? null : 'WARMING UP…');
    setLine('subject', failed ? 'NO SIGNAL' : 'Tuning in…');
    setLine('meta', failed ? "Couldn't reach the station." : null);
    retry?.classList.toggle('hidden', !failed);
    btn?.classList.toggle('hidden', failed);
    return;
  }
  retry?.classList.add('hidden');
  btn?.classList.remove('hidden');
  view = splashView(data, Date.now());

  lamp?.classList.remove('blink');
  lamp?.classList.toggle('on', view.lampOn);
  // §5.5: the dial lamp warms up once when the station answers.
  if (!warmed && view.lampOn) lamp?.classList.add('warm');
  warmed = true;
  if (onair) onair.textContent = view.lampOn ? 'ON AIR' : 'OFF AIR';
  setLine('header', view.header);
  setLine('subject', view.subject);
  setLine('poleA', `◄ ${view.poleA}`);
  setLine('poleB', `${view.poleB} ►`);
  setLine('meta', view.meta);
  setLine('recap', view.recap);
  setLine('played', view.played);
  setLine('streak', view.streak);
  el('streakRow')?.classList.toggle('hidden', !view.streak);
  setLine('yesterday', view.yesterday);

  if (btn) {
    btn.textContent = view.button.label;
    btn.classList.toggle('long', view.button.label.length > 17);
  }

  const marks = el('marks');
  if (marks) {
    // Played: your real markers replace the demo. Otherwise the demo keeps looping.
    const m = view.markers;
    el('dial')?.classList.toggle('demo', !m);
    marks.replaceChildren(
      ...(m ? [...mark(m.t, 'crowd', 3), ...mark(m.take, 'take', 18), ...mark(m.call, '', 10)] : [])
    );
    setKnob(m ? m.call : 100);
  }
};

let lastLoad = 0;

const load = async (): Promise<void> => {
  lastLoad = Date.now();
  try {
    const res = await fetch('/api/init');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: unknown = await res.json();
    if (!isInitResponse(json)) throw new Error('bad init response');
    data = json;
    failed = false;
    writeSession(HANDOFF_KEY, encodeHandoff(json, Date.now()));
  } catch (err) {
    console.error('[hfm] splash init failed', err);
    // Keep showing the last good data if we had some (e.g. a focus refresh failed).
    failed = data === null;
  }
  render();
};

el('btn')?.addEventListener('click', (e) => {
  if (view?.button.action === 'login') {
    showLoginPrompt();
    return;
  }
  // Re-stamp the handoff so the game sees it as fresh.
  if (data) writeSession(HANDOFF_KEY, encodeHandoff(data, Date.now()));
  requestExpandedMode(e, 'game');
});

el('retry')?.addEventListener('click', () => {
  failed = false;
  render();
  void load();
});

// Countdown + refresh when the player comes back from the expanded view.
window.setInterval(render, 30_000);
window.addEventListener('focus', () => {
  // Taps inside the iframe also fire focus; only refetch if the data is a bit old.
  if (Date.now() - lastLoad > 5_000) void load();
});

if (!context.postId) console.warn('[hfm] splash: no postId in context');
void load();
