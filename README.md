# 📻 HIVEMIND FM

**Tune the dial to where the hivemind lands on today's question.**

- Live subreddit: https://www.reddit.com/r/HivemindFM/
- App listing: https://developers.reddit.com/apps/hivemind-fm

HIVEMIND FM is a Devvit Web app built for Reddit's Game of the Day hackathon. It is a solo entry by Jun Yin. The app has been uploaded and installed on r/HivemindFM, but it has not been published to the app directory.

## What it is

Every day the station broadcasts one question on a spectrum, for example *Pineapple on pizza: Crime or delicacy?*. You play on the dial of an old FM radio, 88.0 to 108.0 MHz, with one pole at each end. First you tune to your own honest opinion, which does not score. Then you guess where **everyone else** lands: the middle (median) of all players' opinions. The closer your guess, the more points you get. The in-game goal line is *"Can you read the room?"*

Why it's a daily game and why it belongs on Reddit:

- **One broadcast per UTC day.** It is posted automatically and settled at 00:00 UTC. You get one play per person per day.
- **Comment thread under a pinned comment.** Each broadcast post gets a pinned comment from the app. After you play, **Post my result** replies under that comment *as you*, with an optional one-line "why", so each post turns into an argument about the question.
- **Streaks.** Streaks are counted on every on-air play: 7 streak lamps, your best streak, and the stats Played / Avg / Best / Great guesses (80+ pts).
- **Community crowd result.** The target is built from everyone's opinions. The next day's pinned comment and splash show yesterday's final crowd value, the best guess, and your own final score and standing.
- **Subreddit join prompt.** The end card has a **JOIN r/<subreddit>** button that subscribes you as yourself. If that fails, it falls back to **VISIT r/<subreddit>**.

## How to play

1. **Open the post.** The inline splash shows today's subject, the two poles, the player count, a countdown to the close and a short looping demo. Tap **PLAY** to open the full game.
2. **STEP 1 OF 2: "What do YOU think?"** Drag the blue ● YOU needle (or tap the dial) to your honest opinion. The readout shows e.g. `101.4 FM · leans DELICACY`. *This part doesn't score.* Tap **LOCK MY OPINION**.
3. **STEP 2 OF 2: "Where will EVERYONE ELSE land?"** Drag the red ◆ GUESS needle to where you think the middle of everyone's opinions is. *This is what scores.* Tap **LOCK MY GUESS** (or **◄ change my opinion** to go back).
4. **Reveal.** The station tunes in, an amber CROWD needle sweeps to the crowd value, the histogram of everyone's opinions rises, and the score counts up: `Off by 1.2 MHz · 84 pts so far`. The score card shows the plain label and signal bars, the formula filled in with your numbers, the likely final range while the day is live and, from 5 real players on, a line on how your opinion compares with others.
5. **Post your result (optional).** Type a one-line **why** (max 140 characters, links not allowed), check the reply preview, and tap **POST MY RESULT**. The reply goes under the pinned comment.
6. **Streak.** Come back tomorrow. The new post opens with *"Yesterday you scored X (final), top Y%"*. **PAST DAYS** shows the last 7 broadcasts and yesterday's best guesses.

A **?** button in the top bar opens a three-line rules sheet. A first-time player gets a hand hint on the needle.

### Scoring

The dial is a grid of 201 steps (88.0–108.0 MHz, 0.1 MHz each). `d` is how far your guess is from the crowd value, in MHz.

```
points = max(8, round(100 · e^(−d²/8)))   if d ≤ 6 MHz   (8 = floor for a reasonable miss)
points = 0                                if d > 6 MHz   (cut-off)
```

| d (MHz) | 0 | 0.5 | 1 | 1.5 | 2 | 3 | 4 | 5 | 6 | 8 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Points | 100 | 97 | 88 | 75 | 61 | 32 | 14 | 8 (floor) | 8 (floor) | 0 | 0 |

| On-screen label | Band | Points | Miss |
|---|---|---|---|
| Spot on! | LOCKED ON | 97–100 | d ≤ 0.5 |
| Very close | CLEAR SIGNAL | 88–96 | d ≤ 1.0 |
| Close | SOME STATIC | 60–87 | d ≤ 2.0 |
| Not quite | HEAVY STATIC | 8–59 | d ≤ 6.0 |
| Way off | DEAD AIR | 0 | d > 6.0 |

Signal bars = `ceil(points / 20)`. The same `points()` function is used for the live score, the final rescoring and the leaderboard. The code is in `src/shared/scoring.ts`.

### The crowd value and the house estimate

- The crowd value **T** is a weighted median of the real opinions (step 1) **plus 10 seed votes**, the *house estimate*. Guesses (step 2) never count toward T. The seed votes are spread as a normal curve around a prior that is set per question ("lean % toward pole B" and a spread).
- The house share of the weight is `10 / (10 + n)`, where `n` is the number of real players. It is 100% with no players, 50% at 10 and 33% at 20. Its bars are drawn striped in the chart, and they fade as real players join.
- While **n < 20**, the crowd value is labelled an estimate everywhere: `EST. 99.7` instead of `CROWD 99.7`, "Expected crowd leans …", and an honest line such as `3 real players + house estimate 77%`. The same wording is used in the splash, the past-days list, the pinned comment and the FINAL reply.

### Live vs final score

- When you lock your guess you see a **live** score (`pts so far`, in a dashed box) against the current T, plus a likely final range (e.g. `18 now · likely 10–40 as more players join`).
- At **00:00 UTC** (= 08:00 UTC+8) the day settles. T is frozen as `T_final`, every on-air play is rescored, and stats and the leaderboard use the **final** score. Your streak is counted when you submit and settlement never changes it.
- Opening a broadcast after it closed gives a **practice** play. It is scored against `T_final`, but it is not counted and does not change the histogram or your streak.

**Why the crowd value is never shared before settlement:** anyone reading the thread could otherwise copy it as their guess. Before settlement the reply contains only the score, the absolute miss distance (`missed the crowd by 1.4 MHz`, with no direction), your own side, your streak and your "why". Once the day is FINAL, the crowd value and your guess are added inside a `>!spoiler!<`. The pinned comment only ever shows *yesterday's* settled value. Only you see the live crowd value, after you have locked your own guess.

## Daily cycle

Scheduler tasks in `devvit.json`, all idempotent and guarded by Redis locks:

| Task | Cron | What it does |
|---|---|---|
| `daily-broadcast` | `0 0 * * *` | Closes yesterday's broadcast (`closeDay`), then creates today's (`ensureDay`) |
| `ensure` | `*/30 * * * *` | Same two steps as a catch-up: does nothing if they already ran, and retries a failed pinned comment |

The `onAppInstall` trigger also runs `ensureDay`, so a fresh install posts its first broadcast right away.

**`ensureDay`** picks today's question, submits the custom post (`📻 HIVEMIND FM #3 — Pineapple on pizza: Crime or Delicacy?`), and posts the pinned comment from the app account (distinguished and stickied). The pinned comment invites replies and includes yesterday's settled result and best guess.

**Question bank** (`src/shared/broadcasts.json`): **21 scheduled questions** (one per UTC day, starting 2026-12-07) and **15 reserve questions**. A unit test runs every bundled entry through a content filter (`bank-filter.ts`): length limits, no one-sided priors, a topic blocklist, no near-duplicates. For each day the question is chosen in this order:

1. a moderator-queued question for that day;
2. the bundled question scheduled for that day;
3. the next unused reserve question;
4. a rerun of the bank question that aired longest ago (at least 30 days). If no question is that old yet, the bank is re-aired in rotation, so a day is never blank.

**Moderator menu items** (in `devvit.json`):

- *Hivemind FM: post today's broadcast* (subreddit menu): runs `ensureDay` now. It is idempotent and opens the post.
- *Hivemind FM: queue a broadcast* (subreddit menu): a form with broadcast #, subject (≤ 40 chars), two poles (≤ 18 chars), the house guess (lean % 0–100) and the spread (12–28%), and an optional question. It overrides the bundled question for that day without a redeploy.
- *Hivemind FM: close day & rescore now* (post menu, only on this app's posts): force-settles that post's day. Later plays on it become practice plays.

**Numbering.** Internal day indexes count from 2026-12-07 (Redis keys, bundled schedule). Players see a per-install number: the first broadcast of each install is **#1** (stored once in `hfm:meta.firstDay`).

**Close and settlement (`closeDay`).** It computes `T_final` from the day's opinions and rescores every on-air play. It also fills the leaderboard (ties go to the earlier submit), updates user stats (total, best, great guesses), stores the day's final score counts for "top Y%" ranks, and expires the plays and leaderboard 30 days later. Then it replies under the pinned comment with the **`🔒 FINAL`** result: the crowd value, its lean, the player count (plus the house-estimate share while n < 20) and the best guess.

**Recap card.** The next day, the splash and the first game screen show *"Yesterday you scored 81 (final), top 12%"*. With fewer than 5 ranked players, or a bottom-half finish, it shows `#3 of 4` instead.

## Architecture (Devvit Web)

- **Splash (inline, `splash.html` + `splash.ts`):** plain TypeScript and CSS, no React and no Tailwind, so the feed stays fast. In the current build it is about 9 KB of gzipped JS, against about 81 KB for the game bundle. The static radio markup paints before any JS runs. The splash calls `/api/init` and hands the response to the game through `sessionStorage`, so the expanded view opens already filled in. It opens the game with `requestExpandedMode`.
- **Game (expanded, `game.html` + `game.tsx`):** React 19 + Tailwind CSS 4, built with Vite.
- **Server:** a Hono app (`src/server/index.ts`) on Devvit's Node server.
  - Player API: `GET /api/init`, `POST /api/submit`, `GET /api/signal`, `POST /api/share`, `GET /api/logbook`, `POST /api/subscribe`.
  - Internal: `/internal/menu/{post-today,queue-broadcast,close-day}`, `/internal/form/queue-broadcast-submit`, `/internal/scheduler/{daily-broadcast,ensure}`, `/internal/triggers/on-app-install`.
- **Reddit I/O isolation:** `src/server/core/reddit-io.ts` is the only module that calls the Reddit API (submit post, pinned comment + distinguish, replies, subscribe). The game core takes it as a dependency, and the tests swap in a fake.
- **Sharing:** the reply is posted with `runAs: 'USER'`. If that fails, the app account posts a structured line with no user free text (`u/name played …`). If both fail, the text is copied to the clipboard with an **OPEN THE POST** button. The "why" text is sanitized: one line, ≤ 140 chars, no links, Reddit markdown escaped.
- **Permissions (`devvit.json`):** `redis`, and `reddit` with `scope: "user"` and `asUser: ["SUBMIT_COMMENT", "SUBSCRIBE_TO_SUBREDDIT"]`.
- **Shared pure modules (`src/shared`)**, used by the client, the server and the tests: `scoring.ts` (grid, T, points, bands, ranges, ranks), `day.ts` (UTC day math, numbering, streaks), `broadcasts.ts` (bank, queue validation, picking), `share.ts` (reply text and the no-leak rule), `copy.ts` (player-facing wording).

**Redis keys** (all prefixed `hfm:`):

| Key | Type | Contents |
|---|---|---|
| `hfm:day:<N>` | hash | post id, permalink, pinned comment id, broadcast JSON, source, status, `tFinal`, `nFinal`, final score counts |
| `hfm:post:<postId>` | string | post → day |
| `hfm:takes:<N>` / `hfm:calls:<N>` | hash | opinions / guesses histogram (grid position → count) |
| `hfm:n:<N>` | string | real player count |
| `hfm:plays:<N>` | hash | userId → play JSON (opinion, guess, live, final, time, mode, shared); one per user (`hSetNX`) |
| `hfm:lb:<N>` | sorted set | leaderboard (final score, earlier submit wins ties) |
| `hfm:user:<userId>` | hash | name, streak, max streak, last day, played, totals, best, great guesses, onboarded, subscribed |
| `hfm:queue` | sorted set | moderator-queued broadcasts (score = day) |
| `hfm:used` | hash | broadcast id → day it last aired |
| `hfm:meta` | hash | `firstDay`, `lastEnsuredDay`, `lastClosedDay` |
| `hfm:lock:{ensure,close}:<N>`, `hfm:lock:share:<N>:<userId>` | string | `SET NX` locks with expiry |

```
src/
├── client/
│   ├── splash.html · splash.ts · splash.css   inline feed view (no React)
│   ├── game.html · game.tsx · game.css        expanded view (React)
│   ├── theme.css                              radio theme + bundled font
│   ├── audio.ts                               Web Audio synth + haptics (game only)
│   ├── api.ts · storage.ts · toast.ts
│   ├── game/   Dial, Reveal, EndCard, Logbook, SignalChart, SignalBars, …
│   └── lib/    dial, format, labels, sound, onboarding, handoff (pure, tested)
├── server/
│   ├── index.ts                               Hono app
│   ├── routes/ api, menu, forms, scheduler, triggers
│   ├── core/   game, days, store, reddit-io, deps, types
│   └── test/   fake Redis, fake Reddit IO, harness
└── shared/     scoring, day, broadcasts(.json), share, copy, bank-filter, api
```

## Design notes

- **Theme:** a 1970s tabletop transistor radio, with a walnut cabinet, a cream faceplate, an ink readout window with amber digits, a tuning knob that turns with the needle, a speaker grille and an ON AIR lamp. It uses one fixed palette (the same in light and dark Reddit), 3 px ink outlines, flat offset shadows and no image files. The loading, error, logged-out and closed states are drawn in the same radio style.
- **Font:** Archivo Black (OFL), bundled locally from `@fontsource` as one latin-subset woff2, with no external font requests.
- **Sound:** all sounds are synthesized with Web Audio, with no audio files: detent ticks every 0.5 MHz while dragging, a thunk when you lock your opinion, a lock-in chord, a static sweep on the reveal, count-up ticks, a sting per score band and a streak-lamp clunk. While you drag your guess, a static bed plays at a constant level, so the sound cannot reveal where the crowd is. Audio starts only after a user gesture, and the mute toggle in the top bar is remembered.
- **Haptics:** `navigator.vibrate` where it exists (Android), independent of the mute toggle.
- **Reduced motion:** under `prefers-reduced-motion` the reveal skips the sweep, the count-up and the shake, the splash demo shows its final frame, and haptics are off.
- **Accessibility:** the dial is a keyboard-operable `role="slider"`. The arrow keys move it ±0.1 MHz, Shift+arrows and PageUp/PageDown ±1.0, and Home/End jump to the poles. Its `aria-valuetext` reads like the readout. The markers can be told apart without colour: YOU is a round pin with a solid needle, and GUESS is a diamond with a dashed needle. Ink on the cream faceplate is about 14:1 contrast, and the cream-on-red primary buttons use 20 px heavy text (WCAG AA large-text level).

## Development

Requirements: Node **24.18.0** (`.nvmrc`; `package.json` requires ≥ 24) and a Reddit account logged into the Devvit CLI.

```bash
npm install
npm run login        # devvit login
npm run build        # vite build → dist/client + dist/server
npm run test:types   # tsc --build
npm run lint         # eslint
npm run test:unit    # node --test over src/**/*.test.ts
npm run playtest     # devvit playtest on r/hivemind_fm_dev
npm run deploy       # test:types + lint + devvit upload
```

- **Tests:** `npm run test:unit` runs the pure modules and the server game core (against an in-memory fake Redis and fake Reddit IO) with Node's built-in test runner. Currently **300 tests, all passing**. CI (`.github/workflows/ci.yaml`) runs the type check, lint and tests.
- **Playtest:** `npm run playtest` uses the single `devvit.json`. Its `dev.subreddit` is `hivemind_fm_dev`, so the CLI neither creates a new playtest subreddit nor rewrites the file. Leave `DEVVIT_SUBREDDIT` unset. There are no dev-only menu items. To play the same day again, use a fresh test account or wait for the next day.
- **Install:** `npm run deploy` uploads a new version, and `npx devvit install <subreddit>` installs it on a subreddit you moderate. The install trigger posts the first broadcast. The app is intentionally **not published**: it runs as an uploaded app installed on r/HivemindFM for the hackathon.

## Honest notes

- Built by one person with AI coding assistance (Claude Code).
- **Small crowds early on.** With few real players the crowd value is mostly the house estimate. The game says so (`EST.`, the real player count and the house percentage) rather than pretending a crowd exists.
- **Skipped on purpose:** push notifications for final scores (`@devvit/notifications` is marked experimental, and the only alternative was spammy u/ mentions). Settlement instead posts one `🔒 FINAL` reply, plus the in-app recap the next day. Devvit Journeys is not used.
- Reruns only re-air bundled questions; moderator-queued custom questions are not re-aired.

## License

BSD-3-Clause (see `LICENSE`, inherited from the Devvit template).
