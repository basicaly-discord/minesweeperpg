# Minesweeper Online RPG v10

## Run it on your computer
Install Node.js 20 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Open a second private window to duel yourself.
Saves go to `data.json` (and Upstash Redis if configured).

## What's new in v10
- **Organized Left Sidebar Navigation:** Everything is sorted into clear, grouped packets on the left (`Play`, `Progression`, `Social & Ranks`, `Customization`), and the main workspace is wider and roomier (`max-width: 1320px`).
- **Faster Mine Clicking:** Zero-latency optimistic click feedback, instant flag drawing, and a tighter WebSocket input flow so squares respond immediately.
- **Win Breakdown Popup (Right Side):** Winning a board slides open a compact summary card on the right showing:
  - Time, **3BV**, **3BV/s**, **CPS** (clicks per second), **Clicks**
  - **Perfect ZiNi** estimate & efficiency %
  - **Run gains:** Gold, Iron, XP, Gems (if earned), current **Win Streak**, and **Personal Best** badge.
- **Time Leaderboards & Records:** Dedicated leaderboards for Beginner / Intermediate / Expert times (Season & All-Time), Daily board, Win Streaks, 3BV/s, Trophies, Duels, Dungeon depth, and Clubs.
- **Trophies & Trophy Case:** Earn bronze/silver/gold/platinum trophies for hardcore feats (sub-10s Beginner, sub-40s Intermediate, sub-100s Expert, high 3BV/s, long streaks, deep dungeon floors, duel milestones) displayed right on player profiles.
- **More Hardcore Titles:** Unlockable prestige titles (Logic Purist, Speed Demon, Mine Surgeon, Grand Architect, Iron Will, Abyss Lord, Apex Sweeper, etc.) with crisp display fonts.
- **Live Win Streaks:** Current and best win streaks tracked across header stats, profiles, leaderboards, and the win popup.
