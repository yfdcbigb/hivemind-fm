## Hivemind FM

A daily Reddit game (Devvit Web): say what YOU think on a radio dial, then guess where EVERYONE ELSE lands. One broadcast per day, settled at 00:00 UTC.

Stack: [Devvit](https://developers.reddit.com/) Web, [Vite](https://vite.dev/), [React](https://react.dev/), [Hono](https://hono.dev/), [Tailwind](https://tailwindcss.com/), TypeScript. Design: `../docs/design.md`; platform notes: `../docs/platform-spike.md`.

## Commands

- `npm run build`: builds the client (`dist/client`) and server (`dist/server`)
- `npm run test:types` · `npm run lint` · `npm run test:unit`
- `npm run playtest`: playtest on r/hivemind_fm_dev (see below)
- `npm run deploy`: type-check, lint and upload a new version
- `npm run launch`: deploy + publish for review
- `npm run login`: log the CLI into Reddit

## Playtest

`npm run playtest` is the only way to playtest. It runs `devvit playtest` with the single `devvit.json`. The subreddit comes from `dev.subreddit` (`hivemind_fm_dev`) in that file.

- `dev.subreddit` is read only by the CLI in dev mode (`getSubreddit('Dev')`). It does not change what gets installed in production or where.
- Because `dev.subreddit` is set, neither `devvit playtest` nor `devvit upload` writes to `devvit.json`. Without it, both create a default playtest subreddit and write its name into the file.
- `DEVVIT_SUBREDDIT` in the environment or `.env` overrides it. Leave that unset.

There is no dev-only config or menu item (the "reset my play" helper was removed in Session C2). To replay a day, use a new day or a fresh test account.
