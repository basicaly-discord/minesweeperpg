# BVForge

BVForge is a classic Minesweeper game and player community with a Windows 95/98-inspired interface. It includes standard boards, daily challenges, multi-floor Dungeon runs, player duels, profiles, progression, cosmetics, clubs, chat, and replay links.

## Play BVForge

Open the hosted site in a modern browser and create an account or log in. The first-run welcome panel and in-game quick tutorial explain the basics.

### Game modes

| Mode | Board or format |
| --- | --- |
| Beginner | 9 × 9, 10 mines |
| Intermediate | 16 × 16, 40 mines |
| Expert | 30 × 16, 99 mines |
| Daily board | One daily challenge |
| Dungeon run | Multi-floor run with rooms, relics, and rewards |
| Duel | Head-to-head match against another player |
| Custom size | Configure a personal board |

### Controls

- **Mouse:** left-click to reveal; right-click to place or remove a flag.
- **Touch:** tap to reveal; press and hold a covered square to flag it. Flag mode is also available.
- **Keyboard:** arrow keys move through the board; Enter reveals; F flags; C chords an open number; G toggles Flag mode; H opens Help; F2 starts a new board.
- **Chord:** when the number of surrounding flags matches an open number, use the chord action to reveal its remaining covered neighbours. Check your flags first.

The board includes a timer, mine counter, zoom, and Fit control. Sound and control preferences are available in Settings.

## Run IDs and replays

Every Solo, Daily, Dungeon, and Duel run receives a server-issued numeric ID. The active run appears at `/game/<id>`; Duel participants receive their own run IDs.

Completed Solo and Daily games are saved whether they are won or lost. Dungeon replays preserve recorded floors, including the final failed or abandoned floor when replay data exists. Duel results are saved to each player's replay history. The account replay list keeps the 50 most recent entries.

Replay links can be opened directly. The replay viewer supports stepping, play/pause, playback speed, and floor selection for Dungeon runs. Recording is capped at 5,000 actions per board to keep storage bounded; the viewer clearly marks a replay that reaches the limit.

## Local development

Requirements: Node.js 18 or newer.

```bash
npm install
npm start
```

The server listens on port `3000` by default. Open `http://localhost:3000`. The HTTP site and WebSocket connection use the same server.

Run the project checks and automated tests before submitting changes:

```bash
npm test
```

`npm test` first runs the static preflight checks, then the automated tests in `test/` (unit tests of the game rules and a real server started on a spare port). The static checks compile the server and every inline frontend script, then verify important run-ID, replay, tutorial, accessibility, and browser-history features. They are static checks, not a substitute for testing a live deployment in a browser.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP/WebSocket port. Defaults to `3000`. |
| `UPSTASH_REDIS_REST_URL` | Upstash Redis REST URL. |
| `UPSTASH_REDIS_REST_TOKEN` | Token for that same Upstash database. Required with the URL. |
| `DATA_FILE` | Local JSON database path when Redis is not configured. |
| `ADMIN_USERS` | Comma-separated list of administrator usernames. |
| `ADMIN_SECRET` | Secret used by the admin-claim flow. Keep it private. |
| `IP_HASH_SECRET` | Secret used to create private network fingerprints for registration controls. |
| `TRUST_PROXY` | Set to `true` when the server runs behind a reverse proxy, so the client address is read from `X-Forwarded-For`. |
| `TRUST_PROXY_HOPS` | Optional. Number of trusted proxies in front of the server. With `1`, the last `X-Forwarded-For` entry is used, which a visitor cannot forge. Unset keeps the old behaviour (first entry). |

Run a single server instance. Accounts, live games, duels and chat are held in that process's memory and written to the database in batches, so two instances sharing one database would overwrite each other's data. Set the Redis URL and token so data survives restarts. Registration requires `IP_HASH_SECRET`. Do not put Redis tokens, admin secrets, or other credentials into source files, screenshots, issues, or chat. Use private environment-variable settings and rotate credentials that may have been exposed.

There is no built-in default administrator username. Configure `ADMIN_USERS` or use a strong, private `ADMIN_SECRET` claim flow.

## Project files

- `index.html` — frontend, styles, gameplay controls, profile, settings, replay views, and embedded pixel-art sprite sheets.
- `assets/` — standalone copies of the uploaded PNG sprite sheets, also served by the server.
- `server.js` — HTTP and WebSocket server, game logic, authentication, persistence, leaderboards, and replay storage.
- `scripts/check.js` — syntax and key-feature preflight checks.

BVForge keeps the classic Minesweeper look deliberately: familiar bevels, clear board cells, and compact game-first screens rather than a modern dashboard. The compact menu is the default; advanced sections are opt-in. Number palettes keep the familiar 1–8 color meanings, and the customization screen previews each palette before it is equipped.
