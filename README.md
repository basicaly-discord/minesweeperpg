# Minesweeper Online RPG (v2.1)

## Run it on your computer
Install Node.js 20 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Open a second private window to duel yourself.
Saves go to `data.json`.

## What's new in v2.1
- **No emoji clutter:** replaced UI emojis with crisp inline SVG icons and clean text labels.
- **Profiles (PFPs & Country Flags):** pick a custom avatar emblem and country flag in Controls or your Profile. Visible across Online, Profiles, Duels, Leaderboards, Clubs, and Chat.
- **Interactive Awards with Free Cosmetics:** click any Achievement in the Achievements tab to inspect it and claim/equip its free reward (board styles, number fonts, number color palettes, and milestone text fonts).
- **Custom Fonts for Milestones:** unlock distinct player name/header text fonts as you hit win, speed, duel, dungeon, and level milestones.
- **Expanded Normal Themes:** 20+ everyday, understated themes (Classic, Paper, Slate, Sage, Sand, Linen, Mist, Spruce, Harbour, Olive, Clay, Pewter, Cream, Parchment, Charcoal, Graphite, Dusk, Espresso, Teal 95, Night) plus seasonal themes.

## Put it online for free (Render + Upstash)
1. **GitHub:** upload `server.js`, `index.html`, `package.json` and this file to a repository.
2. **Upstash** (upstash.com): create a free Redis database and copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. **Render** (render.com): New > Web Service > pick your repository.
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
   - Environment variables: add the two Upstash values.
