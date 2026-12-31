"use strict";
// Every number that controls the in-game economy lives here. Nothing is bought with real money.
const int = (name, fallback) => { const n = Number(process.env[name]); return Number.isInteger(n) && n >= 0 ? n : fallback; };

module.exports = {
  // gold and iron for winning a board (before gear bonuses); harder boards pay more, also per minute
  modes: {
    beginner: { gold: 1, iron: 0, xp: 10, dailyPaidWins: 10 },
    intermediate: { gold: 4, iron: 1, xp: 50, dailyPaidWins: 15 },
    expert: { gold: 16, iron: 3, xp: 180, dailyPaidWins: 20 },
    ng_beginner: { gold: 1, iron: 0, xp: 8, dailyPaidWins: 10 },
    ng_intermediate: { gold: 3, iron: 1, xp: 40, dailyPaidWins: 15 },
    ng_expert: { gold: 12, iron: 2, xp: 140, dailyPaidWins: 20 },
    daily: { gold: 8, iron: 1, xp: 80, dailyPaidWins: 1 },
  },
  min3BV: int("ECON_MIN_3BV", 4), // boards easier than this pay no materials
  priceMultipliers: { gold: 8, gems: 6, iron: 4, tokens: 4 }, // applied to base shop prices
  gearCost: (l) => ({ gold: 800 * (l + 1) * (l + 1), iron: 18 * (l + 1), ...(l >= 2 ? { gems: 16 * l } : {}) }),
  clubCost: 5000,
  customPaidWins: 10, // paid custom-board wins per day
  // One-off grant for a brand new account, so the rebalanced prices are reachable from day one.
  welcome: { gold: 400, iron: 20 },
  quests: {
    d_win: { gold: 2 }, d_cells: { gold: 1 }, d_floor: { gold: 2 },
    w_int: { gold: 10, gems: 1 }, w_pvp: { gold: 8, gems: 1 },
    c_clean: { gold: 4 }, c_fast: { gold: 3 }, c_expert: { gold: 9, gems: 1 },
    s_win: { tokens: 60 }, s_floor: { tokens: 70 }, s_cells: { tokens: 60 }, s_duel: { tokens: 90 },
  },
  seasonEnd: { goldPerTier: 40, gemsPerTier: 1, goldPerToken: 1 },
  dailyGemChance: 3, // percent
  // shown to players; keep in step with the chances used in server.js
  odds: [
    ["Daily board win: 1 gem", "3%"],
    ["Daily reward iron", "20%"],
    ["Daily reward gem (every 7th day only)", "10%"],
    ["Dungeon floor: potion / gem / scroll on the board", "12% / 4% / 5%"],
    ["Picked-up dungeon gem is usable", "10%"],
    ["Dungeon boss floor: 1 gem", "15%"],
  ],
};
