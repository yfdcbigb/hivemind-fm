/**
 * Inline splash (design §6.1). Plain TS on purpose — no React — to stay well
 * under the 60 KB gz splash budget. Fetches /api/init, renders the start card
 * and hands the response to game.html through sessionStorage.
 */
import './index.css';

import { context, requestExpandedMode, showLoginPrompt } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';
import { pctOf } from './lib/dial';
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

const needle = (p: number, kind: '' | 'take' | 'crowd' | 'idle'): HTMLElement => {
  const n = document.createElement('span');
  n.className = kind ? `needle ${kind}` : 'needle';
  n.style.left = `${pctOf(p)}%`;
  return n;
};

const render = (): void => {
  const lamp = el('lamp');
  const onair = el('onair');
  const retry = el('retry');

  if (!data) {
    lamp?.classList.toggle('blink', !failed);
    lamp?.classList.remove('on');
    setLine('header', failed ? 'NO SIGNAL' : 'WARMING UP…');
    setLine('meta', failed ? "Couldn't reach the station." : null);
    retry?.classList.toggle('hidden', !failed);
    return;
  }
  retry?.classList.add('hidden');
  view = splashView(data, Date.now());

  lamp?.classList.remove('blink');
  lamp?.classList.toggle('on', view.lampOn);
  if (onair) onair.textContent = view.lampOn ? 'ON AIR' : 'OFF AIR';
  setLine('header', view.header);
  setLine('subject', view.subject);
  setLine('poleA', `◄ ${view.poleA}`);
  setLine('poleB', `${view.poleB} ►`);
  setLine('meta', view.meta);
  setLine('played', view.played);
  setLine('streak', view.streak);
  setLine('yesterday', view.yesterday);

  const btn = el('btn');
  if (btn) btn.textContent = view.button.label;

  const band = el('band');
  if (band) {
    const m = view.markers;
    band.replaceChildren(
      ...(m ? [needle(m.take, 'take'), needle(m.t, 'crowd'), needle(m.call, '')] : [needle(100, 'idle')])
    );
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
