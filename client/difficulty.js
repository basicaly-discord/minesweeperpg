"use strict";
// How hard a custom board is, and what it pays. Used by the server and shown in the browser.
const Difficulty = (() => {
  // Mine count, weighted by how crowded the board is. Beginner is about 40, Expert about 1050.
  const score = (w, h, m) => Math.round(m * 10 * (m / (w * h) / 0.2) ** 2);
  const TIERS = [[50000, "☠☠☠ Skull III"], [25000, "☠☠ Skull II"], [10000, "☠ Skull"], [2000, "Extreme"], [600, "Hard"], [150, "Medium"], [0, "Easy"]];
  const name = (s) => TIERS.find(([min]) => s >= min)[1];
  // boards under 81 squares pay experience only, so tiny trick boards cannot be farmed
  const reward = (w, h, m) => {
    const s = score(w, h, m), big = w * h >= 81;
    return { gold: big ? Math.min(360, Math.floor(s / 65)) : 0, iron: big ? Math.min(12, Math.floor(s / 350)) : 0, xp: Math.min(600, Math.floor(s / 6)) };
  };
  // a win on a custom board this hard, with more than 100 squares, can turn up the Golden Wrench
  const CONTRABAND = { score: 2500, squares: 100, percent: 0.1 };
  const contraband = (w, h, m) => w * h > CONTRABAND.squares && score(w, h, m) >= CONTRABAND.score;
  return { score, name, reward, contraband, CONTRABAND };
})();
if (typeof module !== "undefined") module.exports = Difficulty;
