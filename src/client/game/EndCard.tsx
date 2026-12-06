import { navigateTo } from '@devvit/web/client';
import { useState } from 'react';
import type { InitResponse, PlayResult, ShareResponse, SubscribeResponse } from '../../shared/api';
import { formatFm } from '../../shared/scoring';
import { WHY_MAX, sanitizeWhy, shareText } from '../../shared/share';
import { apiPost } from '../api';
import { toast } from '../toast';
import { absoluteUrl, lamps, nextBroadcastIn, postUrl, statusLabel, subredditUrl } from '../lib/format';
import { SignalBars } from './SignalBars';
import { LAMP_FLIP_MS } from './timing';

type ShareState =
  | { kind: 'idle' }
  | { kind: 'posting' }
  | { kind: 'done'; res: ShareResponse }
  | { kind: 'already'; message: string }
  | { kind: 'error'; message: string; copied: boolean | null };

type JoinState = 'idle' | 'joining' | 'joined' | 'visit';

/**
 * JOIN r/<current subreddit> (§6.5): subscribes as the user through
 * POST /api/subscribe. If that fails (or the player is logged out) the button
 * turns into VISIT r/<name>, which opens the subreddit with navigateTo.
 * Hidden when the player already joined through it.
 */
const JoinButton = ({ init }: { init: InitResponse }) => {
  const name = init.subredditName;
  const [state, setState] = useState<JoinState>(init.mode === 'loggedOut' || !init.user ? 'visit' : 'idle');
  const [hidden] = useState(init.user?.subscribed === true);
  if (!name || hidden) return null;

  const join = async () => {
    setState('joining');
    const res = await apiPost<SubscribeResponse>('/api/subscribe');
    if (res.ok && res.data.ok) {
      setState('joined');
      toast(`Joined r/${name}`);
      return;
    }
    setState('visit');
    toast(`Couldn't join from here — tap VISIT r/${name}`);
  };

  if (state === 'joined') {
    return (
      <button type="button" className="btn small join" disabled>
        JOINED r/{name} ✓
      </button>
    );
  }
  if (state === 'visit') {
    return (
      <button type="button" className="btn small join" onClick={() => navigateTo(subredditUrl(name))}>
        VISIT r/{name}
      </button>
    );
  }
  return (
    <button type="button" className="btn small join" disabled={state === 'joining'} onClick={() => void join()}>
      {state === 'joining' ? 'JOINING…' : `JOIN r/${name}`}
    </button>
  );
};

type EndCardProps = {
  init: InitResponse;
  play: PlayResult;
  now: number;
  /** Fresh reveal with motion: the newest streak lamp flips on (§5.5). */
  animate: boolean;
  onLogbook: () => void;
};

const copy = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

/** End card (design §6.5): score, streak, stats, share to the thread, countdown. */
export const EndCard = ({ init, play, now, animate, onLogbook }: EndCardProps) => {
  const [why, setWhy] = useState('');
  const [share, setShare] = useState<ShareState>(
    play.shared ? { kind: 'already', message: 'POSTED ✓' } : { kind: 'idle' }
  );
  const b = init.broadcast;
  const user = init.user;
  const label = statusLabel(play);
  const clean = sanitizeWhy(why);
  const preview = b
    ? shareText({
        day: play.day,
        subject: b.subject,
        poleA: b.poleA,
        poleB: b.poleB,
        take: play.take,
        call: play.call,
        points: play.points,
        bars: play.bars,
        statusLabel: label,
        streak: play.streak,
        why: clean.ok ? clean.why : '',
      })
    : '';

  const post = async () => {
    if (!clean.ok) return;
    setShare({ kind: 'posting' });
    const res = await apiPost<ShareResponse>('/api/share', { why: clean.why });
    if (res.ok) {
      setShare({ kind: 'done', res: res.data });
      toast(res.data.mode === 'user' ? 'Posted to the thread' : 'Posted by HIVEMIND FM for you');
      return;
    }
    if (res.status === 409) {
      setShare({ kind: 'already', message: res.message });
      return;
    }
    if (res.status === 400 || res.status === 401 || res.status === 404) {
      setShare({ kind: 'error', message: res.message, copied: null });
      return;
    }
    // Both USER and APP replies failed (502), no pinned thread (503), or network:
    // last resort = copy the text so the player can paste it (design §7.3 step 5).
    const copied = await copy(preview);
    if (copied) toast('Copied — paste it in the thread');
    setShare({ kind: 'error', message: res.message, copied });
  };

  // Last 7 broadcasts, today on the right: the newest `streak` lamps are lit.
  const lit = lamps(play.streak).reverse();
  const flipNewest = animate && play.counted;

  return (
    <section className="card flex flex-col gap-3">
      <div className="end-head num">
        <span>
          BROADCAST #{play.day} · {play.points} {label}
        </span>
        <SignalBars bars={play.bars} />
      </div>

      <div className="lamp-row num">
        <span className="kicker">ON AIR</span>
        <span className="lamps" role="img" aria-label={`Streak ${play.streak}`}>
          {lit.map((on, i) => (
            <span
              key={i}
              className={`lamp${on ? ' on' : ''}${on && flipNewest && i === lit.length - 1 ? ' flip' : ''}`}
              style={on && flipNewest && i === lit.length - 1 ? { animationDelay: `${LAMP_FLIP_MS}ms` } : undefined}
            />
          ))}
        </span>
        <span>
          streak {play.streak}
          {user ? ` · best ${user.maxStreak}` : ''}
        </span>
      </div>

      {user && (
        <div className="tiles">
          <div className="tile">
            <b>{user.played}</b>
            <span>Played</span>
          </div>
          <div className="tile">
            <b>{user.avg ?? '—'}</b>
            <span>Avg</span>
          </div>
          <div className="tile">
            <b>{user.best ?? '—'}</b>
            <span>Best</span>
          </div>
          <div className="tile">
            <b>{user.hits80}</b>
            <span>Hits ≥80</span>
          </div>
        </div>
      )}

      {share.kind === 'done' ? (
        <div className="flex flex-col gap-2">
          <p className="font-extrabold">
            {share.res.mode === 'user'
              ? 'Posted to the thread ✓'
              : 'Posted by HIVEMIND FM for you — add your why as a reply!'}
          </p>
          <div className="preview">{share.res.text}</div>
          {share.res.userError && <p className="muted">Reply as you failed: {share.res.userError}</p>}
          <button type="button" className="btn small" onClick={() => navigateTo(absoluteUrl(share.res.permalink))}>
            VIEW THREAD
          </button>
        </div>
      ) : share.kind === 'already' ? (
        <button type="button" className="btn small" disabled>
          {share.message === 'POSTED ✓' ? 'POSTED ✓' : `POSTED ✓ · ${share.message}`}
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="kicker" htmlFor="why">
            Why {formatFm(play.take)}?
          </label>
          <input
            id="why"
            className="why-input"
            maxLength={WHY_MAX}
            value={why}
            placeholder="One line on why you tuned there"
            onChange={(e) => setWhy(e.target.value)}
            disabled={share.kind === 'posting'}
          />
          {!clean.ok && <p className="err">{clean.error}</p>}
          <div className="preview" aria-label="Reply preview">
            {preview}
          </div>
          <button
            type="button"
            className="btn primary"
            disabled={!clean.ok || share.kind === 'posting' || !b}
            onClick={() => void post()}
          >
            {share.kind === 'posting' ? 'POSTING…' : 'POST TO THE THREAD'}
          </button>
          {share.kind === 'error' && (
            <div className="flex flex-col gap-1">
              <p className="err">Didn't post: {share.message}</p>
              {share.copied === true && <p className="muted">Your reply is copied — paste it in the thread.</p>}
              {share.copied !== null && (
                <button type="button" className="btn small" onClick={() => navigateTo(postUrl(init.postId))}>
                  OPEN THE POST
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <JoinButton init={init} />

      <div className="flex items-center justify-between gap-3 border-t-2 border-dashed border-[var(--ink)] pt-3">
        <span className="kicker num">NEXT BROADCAST IN {nextBroadcastIn(init.currentDay, now)}</span>
        <button type="button" className="btn small w-auto shrink-0" onClick={onLogbook}>
          LOGBOOK
        </button>
      </div>
    </section>
  );
};
