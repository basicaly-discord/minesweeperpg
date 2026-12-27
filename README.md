# Minesweeper Online RPG v12

## Run it on your computer
Install Node.js 20 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Open a second private window to duel yourself.
Saves go to `data.json` (and Upstash Redis if configured).

## Admin & Moderation (v12)
- Set `ADMIN_USERS` (comma-separated usernames, e.g. `ADMIN_USERS=admin,mod1`) or `ADMIN_SECRET` in your environment.
- First registered user or any user whose name is in `ADMIN_USERS` automatically gets `isAdmin: true` (and you can also unlock the Admin Panel in-app using `ADMIN_SECRET` if configured, or promote/demote inside the Admin Panel).
- **Moderation actions:**
  - Mute (timed in minutes), Temp Ban (timed in hours), Permanent Ban, Unban / Unmute
  - Force Logout / Kick player
  - Clear Global Chat, Delete/Redact recent chat messages, Broadcast System Announcement
  - Lock / Unlock Duels or Reset Streaks / Elo
- **Giving & Cosmetic features:**
  - Give **Gold**, **Iron**, **Gems**, **Season Tokens**, or **XP / Levels**
  - Give custom **Titles** (and clear titles)
  - Give **Special Name Fonts** (`default`, `serif`, `mono`, `slab`, `condensed`, `smallcaps`, `neon`, `gothic`, `script`)
  - Grant **All Trophies** or **All Achievements**, or reset player stats
- **UI & Tactile Polish:**
  - Colored, organized sidebar packets with crisp active states, hover lift, and active press feel.
  - Special name font classes rendered everywhere: header, chat, leaderboards, online list, clubs, duels, and profiles.

## Default Admin
- `paidgift` is pre-wired as a default admin user (no donor perks).
