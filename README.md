# BV Forge

## Run it on your computer
Install Node.js 20 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Open a second private window to duel yourself.
Saves go to `data.json` (and Upstash Redis if configured).

## What's in BV Forge
- **Default Admin:** `paidgift` is pre-wired into `ADMIN_USERS`.
- **Admin & Mod Panel:** Timed mutes, temp/perm bans, kicks, chat delete/clear, announcements, duel lock, server-wide gift drops (no donor perks), targeted giving (gold, iron, gems, tokens, XP, titles, special name fonts), and mod log.
- **QoL Upgrades:**
  - Auto-save `data.json` on server-side state changes (debounced) + `F2` / quick-replay support.
  - Persistent zoom, keybinds, flag mode, and chat channel in `localStorage`.
  - Live player search/filter in the Admin Panel and **Online Players** tab.
  - Auto-reconnecting WebSocket with clear status feedback, Esc to close modals/popups, and mine-counter accuracy.
  - Win breakdown popup on the right with Time, 3BV, 3BV/s, Perfect ZiNi, CPS, clicks/efficiency, run gains, and streak.
