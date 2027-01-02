"use strict";
// How hard a board is. Used by the server and shown in the browser.
const Difficulty = (() => {
  const LIMITS = { w: [8, 50], h: [8, 40] };
  // Mine count, weighted by how crowded the board is. Beginner is about 40, Expert about 1050.
  const score = (w, h, m) => Math.round(m * 10 * (m / (w * h) / 0.2) ** 2);
  // What a win is worth: a crowded board that falls open in a click or two is not a hard one,
  // so the rating is also held down by the 3BV there really was to solve.
  const earned = (w, h, m, bbbv) => Math.min(score(w, h, m), bbbv * 40);
  const TIERS = [[50000, "☠☠☠ Skull III"], [25000, "☠☠ Skull II"], [10000, "☠ Skull"], [2000, "Extreme"], [600, "Hard"], [150, "Medium"], [0, "Easy"]];
  const name = (s) => TIERS.find(([min]) => s >= min)[1];
  const text = (s) => `${name(s)} (${s.toLocaleString("en")})`;
  const maxMines = (w, h) => Math.floor((w * h) / 2);
  // any numbers in, a playable board out
  function fit(w, h, m) {
    const whole = (v, lo, hi, other) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || other));
    w = whole(w, ...LIMITS.w, 20); h = whole(h, ...LIMITS.h, 16);
    return { w, h, m: whole(m, 1, maxMines(w, h), Math.round(w * h * 0.18)) };
  }
  return { LIMITS, score, earned, name, text, maxMines, fit };
})();
if (typeof module !== "undefined") module.exports = Difficulty;
