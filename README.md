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
| No Guess | Beginner, Intermediate or Expert, always solvable by logic |
| Weekly event | Shared boards, one try each, new format every week |
| Tools and market | Tradable tools with serials, wear, stones and effects; prices in in-game gold only |
| Puzzles | Player-made positions that need patterns but never a guess |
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

Run the project preflight checks before submitting changes:

```bash
npm test
```

The checks compile the server and every inline frontend script, then verify important run-ID, replay, tutorial, accessibility, and browser-history features. They are static checks, not a substitute for testing a live deployment in a browser.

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

For a hosted multi-instance deployment, configure the Redis URL and token for the same persistent database on every instance. Registration requires `IP_HASH_SECRET`. Do not put Redis tokens, admin secrets, or other credentials into source files, screenshots, issues, or chat. Use private environment-variable settings and rotate credentials that may have been exposed.

There is no built-in default administrator username. Configure `ADMIN_USERS` or use a strong, private `ADMIN_SECRET` claim flow.

## Project files

- `index.html` — frontend, styles, gameplay controls, profile, settings, replay views, and embedded pixel-art sprite sheets, icons and avatars.
- `assets/` — the tile and face sprite sheets (also embedded in the page); `assets/faces/` holds the original face drawings.
- `themes.js` — every colour theme. Numbers, flags and mines are all drawn from `assets/tiles.png`, so a new theme only needs colours.
- `server.js` — HTTP and WebSocket server, game logic, authentication, persistence, leaderboards, and replay storage.
- `scripts/check.js` — syntax and key-feature preflight checks.

Numbers on the board come from the single sprite sheet `assets/tiles.png`; each theme only recolours them.

## Sound credits

`assets/sounds/win.mp3` (Retro game notification) and `assets/sounds/lose.mp3` (Arcade retro game over) are from [Mixkit](https://mixkit.co/free-sound-effects/), used under the [Mixkit licence](https://mixkit.co/license/). They are not covered by this project's own terms.

## Art credits

The extra board art is by Kazukiokumura (CC BY-SA 4.0), howeverice (CC0), FrostC (CC BY-SA 4.0), Joe Strout, Clint Bellanger and Kenney (CC BY-SA 3.0) and Nathan Upchurch (CC BY-SA 4.0). Links, licences and changes: [assets/boards/CREDITS.md](assets/boards/CREDITS.md).
