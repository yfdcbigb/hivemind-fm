## Hivemind FM

A daily Reddit game (Devvit Web): say what YOU think on a radio dial, then guess where EVERYONE ELSE lands. One broadcast per day, settled at 00:00 UTC.

Stack: [Devvit](https://developers.reddit.com/) Web, [Vite](https://vite.dev/), [React](https://react.dev/), [Hono](https://hono.dev/), [Tailwind](https://tailwindcss.com/), TypeScript. Design: `../docs/design.md`; platform notes: `../docs/platform-spike.md`.

## Commands

- `npm run build`: builds the client (`dist/client`) and server (`dist/server`)
- `npm run test:types` · `npm run lint` · `npm run test:unit`
- `npm run dev:test`: playtest with the **dev** config, `devvit playtest --config devvit.dev.json` (see below)
- `npm run dev`: playtest with the production `devvit.json`
- `npm run deploy`: type-check, lint and upload a new version
- `npm run launch`: deploy + publish for review
- `npm run login`: log the CLI into Reddit

## Two configs

- `devvit.json` is the **production** config: game, settlement crons, mod menus (post today, queue a broadcast, close day). No dev items.
- `devvit.dev.json` is a full copy of `devvit.json` plus the post menu item **Hivemind FM (dev): reset my play** and `dev.subreddit`. Use it only for playtests (`npm run dev:test`). The reset route also refuses anyone who is not a moderator of the subreddit. Keep both files in sync.
- Before the final deploy, delete `devvit.dev.json`, the `dev:test` script and the dev reset code (recommended; see `../docs/platform-spike.md`, Session C1).
