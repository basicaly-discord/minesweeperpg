"use strict";
// The rating: judges the guesses in a finished game, then turns the game into points, with a reason for each.
const B = require("./board");
const Guesses = require("../public/js/guesses");
const Difficulty = require("../public/js/difficulty");
const START = 100; // also the lowest a rating can go
const TITLES = [[2000, "Master, basically JZE"], [1700, "Elite"], [1400, "Expert"], [1100, "Advanced"], [800, "Skilled"], [500, "Regular"], [250, "Casual"], [0, "Beginner"]];
const title = (elo) => TITLES.find(([min]) => elo >= min)[1];

/* ---------- was it a guess, and did it have to be one? ---------- */
// r: { w, h, mines, actions }. kind: "forced" when no square anywhere was sure to be safe, "avoidable" when one was,
// "mine" when the numbers already proved the clicked square was a mine.
function judge(r, budget = 150000) {
  const { w, h, actions } = r, g = { w, h }, total = r.mines.length, mine = new Set(r.mines);
  const near = Array.from({ length: w * h }, (_, i) => B.around(g, i)), nums = near.map((list) => list.filter((j) => mine.has(j)).length);
  const open = new Set(), flags = new Set(), known = new Set(), sure = new Set(), guesses = [];
  let unknown = 0, started = false;
  // what one number, or two compared, prove; the rest is left to the exact count
  const deduce = () => {
    for (let again = true; again; ) {
      again = false;
      const clues = new Map();
      for (const i of open) {
        if (!nums[i]) continue;
        const rest = near[i].filter((j) => !open.has(j) && !known.has(j) && !sure.has(j)); if (!rest.length) continue;
        const left = nums[i] - near[i].filter((j) => known.has(j)).length;
        if (left === 0 || left === rest.length) { rest.forEach((j) => (left ? known : sure).add(j)); again = true; } else clues.set(i, { rest, left });
      }
      if (again) continue;
      for (const [i, a] of clues) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = (i % w) + dx, b = clues.get(i + dy * w + dx); if ((!dx && !dy) || x < 0 || x >= w || !b) continue;
        const only = b.rest.filter((j) => !a.rest.includes(j)); if (only.length === b.rest.length || b.left - a.left !== only.length) continue;
        for (const j of only) if (!known.has(j)) { known.add(j); again = true; }
        for (const j of a.rest) if (!b.rest.includes(j) && !sure.has(j)) { sure.add(j); again = true; }
      }
    }
  };
  for (const [k, a] of actions.entries()) {
    if (a.a === "f") { a.on ? flags.add(a.i) : flags.delete(a.i); continue; }
    if (started) {
      deduce();
      const plain = new Set(sure); // safe by simple patterns; named before squares that need a long count
      const targets = a.a === "c" ? near[a.i].filter((j) => !open.has(j) && !flags.has(j)) : [a.i];
      if (!targets.every((j) => sure.has(j))) {
        try {
          const p = Guesses.solve({ w, h, total, nums, open, safe: sure, mines: known }, { nodes: budget }), risk = (j) => (sure.has(j) ? 0 : known.has(j) ? 1 : p.risk.get(j) ?? p.outside);
          const worst = Math.max(...targets.map(risk)), covered = Array.from({ length: w * h }, (_, j) => j).filter((j) => !open.has(j)), best = Math.min(...covered.map(risk));
          // squares the exact count settles are settled for good
          for (const [j, v] of p.risk) if (v < 1e-9) sure.add(j); else if (v > 1 - 1e-9) known.add(j);
          if (worst > 1e-9) guesses.push({ k, t: a.t, i: a.i, risk: worst, best, kind: worst > 1 - 1e-9 ? "mine" : best < 1e-9 ? "avoidable" : "forced", spot: best < 1e-9 ? covered.filter((j) => risk(j) < 1e-9).sort((p, q) => plain.has(q) - plain.has(p) || far(p, a.i, w) - far(q, a.i, w))[0] : undefined, lost: a.hit !== undefined });
        } catch (e) { if (!(e instanceof RangeError)) throw e; unknown++; if (a.hit !== undefined) guesses.push({ t: a.t, i: a.i, kind: "unknown", lost: true }); }
      }
    }
    started = true;
    for (const [i] of a.c || []) { open.add(i); sure.delete(i); }
  }
  return { guesses, unknown };
}
const far = (a, b, w) => Math.hypot((a % w) - (b % w), Math.floor(a / w) - Math.floor(b / w));

/* ---------- points ---------- */
const between = (points, x, k) => {
  if (x <= points[0][0]) return points[0][k];
  for (let n = 1; n < points.length; n++) if (x <= points[n][0]) { const a = points[n - 1], b = points[n]; return a[k] + ((b[k] - a[k]) * (x - a[0])) / (b[0] - a[0]); }
  return points.at(-1)[k];
};
// difficulty (as a logarithm) -> points for finishing, and the rating up to which such a board still teaches anything
const LADDER = [[38, 1, 600], [244, 3, 1200], [1053, 8, 2400], [10000, 16, 3000]].map(([d, p, c]) => [Math.log(d), p, c]);
const worth = (d) => (d < 38 ? { base: Math.round(d / 38), top: START + Math.round((500 * d) / 38) } : { base: Math.round(between(LADDER, Math.log(d), 1)), top: Math.round(between(LADDER, Math.log(d), 2)) });
// 3BV/s -> the rating that pace belongs to
const pace = (v) => between([[0, 100], [0.5, 250], [1, 500], [2, 1000], [3, 1400], [4, 1750], [5, 2000], [6.5, 2400]], v, 1);

// useful clicks are in the actions; the mouse track has every press
function clicks(r) {
  let n = 1;
  for (let k = 1; k < r.path.length; k++) { const [t, x, y, held] = r.path[k]; if (held && !r.path[k - 1][3] && t > 0 && t <= r.ms && x >= 0 && y >= 0 && x < r.w && y < r.h) n++; }
  return Math.max(n, r.actions.length);
}
function solved(r) {
  const g = { w: r.w, h: r.h, mine: Array(r.w * r.h).fill(0) }; r.mines.forEach((i) => (g.mine[i] = 1));
  const opened = new Set(r.actions.flatMap((a) => (a.c || []).map(([i]) => i))), seen = new Set(), covered = new Set(); let n = 0;
  for (let i = 0; i < g.mine.length; i++) {
    if (g.mine[i] || seen.has(i) || B.number(g, i)) continue;
    if (opened.has(i)) n++;
    const stack = [i]; seen.add(i);
    while (stack.length) for (const j of B.around(g, stack.pop())) { covered.add(j); if (!seen.has(j) && !B.number(g, j) && !g.mine[j]) { seen.add(j); stack.push(j); } }
  }
  for (const i of opened) if (!seen.has(i) && !covered.has(i)) n++;
  return n;
}

// r: the round plus { level, won, bbbv, ranked }; elo: the rating before it. Returns { change, lines: [[points, reason]] }
function score(r, elo, { guesses }) {
  const where = (i) => `row ${Math.floor(i / r.w) + 1}, column ${(i % r.w) + 1}`, at = (t) => (t / 1000).toFixed(1) + "s", pct = (v) => Math.round(v * 100) + "%";
  const name = { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert" }[r.level] || `a ${r.w}×${r.h} board with ${r.mines.length} mines`;
  const points = r.won ? Difficulty.earned(r.w, r.h, r.mines.length, r.bbbv) : Difficulty.score(r.w, r.h, r.mines.length), { base, top } = worth(points), lines = [];
  // hint: which move it was and where the sure square lay, so the page can show it
  const add = (n, text, x) => { lines.push(x ? [n, text, { k: x.k, i: x.i, spot: x.spot, mine: x.kind === "mine", lost: Boolean(x.lost) }] : [n, text]); return n; }, end = (change) => ({ change, lines });
  if (r.won && !r.ranked) { add(0, r.level !== "custom" ? "This board had too little to solve to count." : "This game does not count."); return end(0); }

  const fatal = r.won ? null : guesses.find((x) => x.lost);
  if (fatal?.kind === "unknown") { add(0, "The last position was too complicated to judge, so your rating stays."); return end(0); }
  if (!r.won && (!fatal || fatal.kind !== "forced")) {
    // the penalty grows with the rating: a strong player is expected not to do this
    const loss = Math.min(elo - START, Math.round(Math.max(1, base) * (1 + elo / 1000)));
    add(-loss || 0, !fatal || fatal.kind === "mine" ? `You opened a square the numbers already proved was a mine${fatal ? ` (${where(fatal.i)})` : ""}.` : `You guessed at ${where(fatal.i)} (${pct(fatal.risk)} mine) while ${where(fatal.spot)} was guaranteed safe.`, fatal);
    if (!loss) add(0, `${START} is the lowest rating, so you lose nothing.`);
    return end(-loss || 0);
  }

  const done = r.won ? r.bbbv : solved(r), share = r.won ? 1 : done / r.bbbv, speed = done / (r.ms / 1000), level = Math.min(pace(speed), top);
  let sum = 0;
  if (!r.won) {
    const even = Math.abs(fatal.risk - 0.5) < 0.02 && fatal.risk - fatal.best < 0.02;
    lines.push([null, `${even ? "You died on a 50/50" : `You died on a forced guess (${pct(fatal.risk)} mine)`} at ${where(fatal.i)}. No square was guaranteed safe, so you lose nothing${done ? ` and keep the points for the ${done} of ${r.bbbv} 3BV (${pct(share)}) you had solved before it` : ". There was nothing solved yet to get points for"}.`]);
    if (!done) return end(0);
  }
  const part = (n) => (r.won ? n : Math.round(n * share));
  if (elo >= top) sum += add(0, `${name}: boards like this stop giving points at ${top}. Play something harder.`);
  else if (elo > level + 400) sum += add(0, `${speed.toFixed(2)} 3BV/s is well below what ${elo} Elo takes. ${r.won ? "Go faster to climb from here." : ""}`.trim());
  else {
    const slow = elo > level + 150, full = slow ? Math.max(Math.min(1, base), Math.round(base / 4)) : base;
    sum += add(part(full), `${r.won ? "Finished" : "Played"} ${name}${slow ? ", at a pace below your rating" : ""}`);
    const quick = Math.max(0, Math.min(base * 3, Math.floor((level - elo) / 50)));
    sum += add(part(quick), quick ? `Speed: ${speed.toFixed(2)} 3BV/s is better than your rating expects` : `Speed: ${speed.toFixed(2)} 3BV/s, about what your rating expects or less`);
    const eff = done / clicks(r), reward = [[1.2, 1], [1, 0.75], [0.85, 0.5], [0.7, 0.25]].find(([min]) => eff >= min)?.[1] || 0;
    sum += add(part(Math.ceil(base * reward)), reward ? `Efficiency: ${pct(eff)}` : `Efficiency: ${pct(eff)}. Bonus points start at 70%`);
    if (r.won && points >= 2000) sum += add(points >= 50000 ? 20 : points >= 25000 ? 15 : points >= 10000 ? 10 : 5, `High difficulty: ${Difficulty.text(points)}`);
  }
  if (fatal && fatal.risk - fatal.best > 0.05) { const cut = Math.ceil(sum / 2); sum += cut && add(-cut, `A better guess was on offer (${pct(fatal.best)} instead of ${pct(fatal.risk)})`); }
  // guesses that worked out, though a safe square was there
  for (const x of guesses.filter((x) => !x.lost && (x.kind === "avoidable" || x.kind === "mine"))) {
    const cut = Math.min(sum, Math.max(1, Math.round(base / 4)));
    sum += add(cut ? -cut : 0, `Lucky guess at ${at(x.t)}: ${where(x.i)} was ${pct(x.risk)} mine, and ${where(x.spot ?? x.i)} was guaranteed safe`, x);
  }
  return end(sum);
}
module.exports = { judge, score, clicks, title, START, TITLES };
