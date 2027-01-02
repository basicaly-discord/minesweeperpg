"use strict";
// Small badges shown next to a name. Used by the server to give them and by the page to draw them. Rarest last.
const Flairs = (() => {
  const number = (n) => ({ id: `n${n}`, number: n, name: `${n}`, how: n === 8 ? "Open an 8 on a standard board" : `Open a ${n} on a standard board` });
  const LIST = [
    ...[1, 2, 3, 4].map(number),
    { id: "w10", text: "10", kind: "feat", name: "10 wins", how: "Win 10 games" },
    { id: "luck", text: "50/50", kind: "luck", name: "Coin flip", how: "Win a ranked game after surviving a 50/50" },
    number(5),
    { id: "exp", text: "EXP", kind: "feat", name: "Expert cleared", how: "Win a ranked Expert game" },
    { id: "b5", text: "<5s", kind: "quick", name: "Beginner under 5", how: "Win a ranked Beginner game in under 5 seconds" },
    { id: "eff", text: "100%", kind: "skill", name: "Efficient", how: "Win a ranked Intermediate or Expert game with at least 100% efficiency" },
    { id: "w100", text: "100", kind: "feat", name: "100 wins", how: "Win 100 games" },
    { id: "i30", text: "<30s", kind: "quick", name: "Intermediate under 30", how: "Win a ranked Intermediate game in under 30 seconds" },
    { id: "e100", text: "<100s", kind: "quick", name: "Expert under 100", how: "Win a ranked Expert game in under 100 seconds" },
    number(6),
    { id: "elo1000", text: "1000", kind: "elite", name: "1000 Elo", how: "Reach 1000 Elo" },
    { id: "hard", text: "EXTREME", kind: "hard", name: "Extreme board", how: "Win a ranked game on a board of Extreme difficulty" },
    { id: "w1000", text: "1000", kind: "feat", name: "1000 wins", how: "Win 1000 games" },
    { id: "e60", text: "<60s", kind: "quick", name: "Expert under 60", how: "Win a ranked Expert game in under 60 seconds" },
    number(7),
    { id: "skull", text: "SKULL", kind: "hard", name: "Skull board", how: "Win a ranked game on a board of Skull difficulty" },
    { id: "elo2000", text: "MASTER", kind: "elite", name: "Master", how: "Reach 2000 Elo" },
    number(8),
  ];
  // a title, not a flair: accounts from the old BVForge always have it, and nobody can earn it now
  const LEGACY = { id: "legacy", text: "LEGACY", kind: "legacy", name: "Legacy", how: "Played on the old BVForge" };
  const BY_ID = Object.fromEntries([LEGACY, ...LIST].map((f) => [f.id, f])), MAX = 1;
  // what one game earns. run: the saved summary; wins, peak: the player's totals after it; efficiency: 1 is 100%
  function earned({ run, numbers, wins, peak, efficiency, flip, worth }) {
    const ids = [], win = run.won && run.ranked, under = (s) => win && run.ms < s * 1000, at = (level) => run.level === level;
    if (run.level !== "custom") for (const n of numbers) ids.push(`n${n}`);
    for (const k of [10, 100, 1000]) if (wins >= k) ids.push(`w${k}`);
    for (const k of [1000, 2000]) if (peak >= k) ids.push(`elo${k}`);
    if (win && at("expert")) ids.push("exp");
    if (at("beginner") && under(5)) ids.push("b5");
    if (at("intermediate") && under(30)) ids.push("i30");
    if (at("expert") && under(100)) ids.push("e100");
    if (at("expert") && under(60)) ids.push("e60");
    if (win && (at("intermediate") || at("expert")) && efficiency >= 1) ids.push("eff");
    if (win && flip) ids.push("luck");
    if (win && worth >= 2000) ids.push("hard");
    if (win && worth >= 10000) ids.push("skull");
    return ids;
  }
  // what to show when a player has not chosen: the rarest one
  const best = (got) => LIST.filter((f) => got.includes(f.id)).slice(-1).map((f) => f.id);
  return { LIST, BY_ID, MAX, earned, best };
})();
if (typeof module !== "undefined") module.exports = Flairs;
