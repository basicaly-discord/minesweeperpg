"use strict";
const Guesses = (() => {
// Works out which moves in a finished run were guesses, and how likely each was to survive.
// Only what was visible at the time is used: opened squares, their numbers and the mine total.
// Flags are ignored, because a flag is only the player's opinion.
const NODE_LIMIT = 300000; // for one move

function neighbors(i, w, h) {
  const x = i % w, y = Math.floor(i / w), out = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) out.push(ny * w + nx);
  }
  return out;
}
const lf = [0];
const logFact = (n) => { while (lf.length <= n) lf.push(lf[lf.length - 1] + Math.log(lf.length)); return lf[n]; };
const logC = (n, k) => (k < 0 || k > n ? -Infinity : logFact(n) - logFact(k) - logFact(n - k));
const convolve = (a, b) => {
  const out = new Array(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => { if (x) b.forEach((y, j) => { out[i + j] += x * y; }); });
  return out;
};

// Every way of placing mines in one connected group of squares, counted by number of mines.
function enumerate(cells, rules, budget) {
  const at = new Map(cells.map((c, i) => [c, i])), of = cells.map(() => []);
  const rs = rules.map((r) => ({ need: r.need, left: r.cells.length }));
  rules.forEach((r, j) => r.cells.forEach((c) => of[at.get(c)].push(j)));
  const value = new Array(cells.length).fill(0), ways = new Array(cells.length + 1).fill(0);
  const mines = cells.map(() => new Array(cells.length + 1).fill(0));
  const walk = (i, k) => {
    if (--budget.nodes < 0) throw new RangeError("too complex");
    if (i === cells.length) { ways[k]++; for (let c = 0; c < i; c++) if (value[c]) mines[c][k]++; return; }
    for (const v of [0, 1]) {
      let ok = true;
      for (const j of of[i]) { const r = rs[j]; r.left--; r.need -= v; if (r.need < 0 || r.need > r.left) ok = false; }
      value[i] = v;
      if (ok) walk(i + 1, k + v);
      for (const j of of[i]) { const r = rs[j]; r.left++; r.need += v; }
    }
  };
  walk(0, 0);
  return { cells, ways, mines };
}

// Returns { logTotal, risk: Map(square -> mine probability), outside } for one board state.
function solve({ w, h, total, nums, open, safe, mines = new Set() }, budget) {
  total -= mines.size;
  const rules = [], frontier = new Map();
  for (const i of open) {
    const cells = neighbors(i, w, h).filter((c) => !open.has(c) && !safe.has(c) && !mines.has(c));
    if (!cells.length) continue;
    const rule = { need: nums[i] - neighbors(i, w, h).filter((c) => mines.has(c)).length, cells };
    rules.push(rule);
    for (const c of cells) { if (!frontier.has(c)) frontier.set(c, []); frontier.get(c).push(rule); }
  }
  const seen = new Set(), groups = [];
  for (const start of frontier.keys()) {
    if (seen.has(start)) continue;
    const cells = [start], used = new Set();
    seen.add(start);
    for (let q = 0; q < cells.length; q++) for (const r of frontier.get(cells[q])) {
      used.add(r);
      for (const c of r.cells) if (!seen.has(c)) { seen.add(c); cells.push(c); }
    }
    groups.push(enumerate(cells, [...used], budget));
  }
  let rest = 0;
  for (let i = 0; i < w * h; i++) if (!open.has(i) && !safe.has(i) && !mines.has(i) && !frontier.has(i)) rest++;
  const pre = [[1]], post = new Array(groups.length + 1);
  groups.forEach((g, i) => pre.push(convolve(pre[i], g.ways)));
  post[groups.length] = [1];
  for (let i = groups.length - 1; i >= 0; i--) post[i] = convolve(post[i + 1], groups[i].ways);
  const all = pre[groups.length];
  // weight for "k mines on the frontier": ways to put the others among the remaining squares
  let top = -Infinity;
  all.forEach((n, k) => { if (n) top = Math.max(top, Math.log(n) + logC(rest, total - k)); });
  if (top === -Infinity) return { logTotal: -Infinity, risk: new Map(), fixed: new Map(), outside: 0 };
  const weight = (k) => Math.exp(logC(rest, total - k) - top);
  let sum = 0, restMines = 0;
  all.forEach((n, k) => { if (n) { const p = n * weight(k); sum += p; restMines += p * (total - k); } });
  const risk = new Map();
  groups.forEach((g, gi) => {
    const others = convolve(pre[gi], post[gi + 1]);
    g.cells.forEach((c, ci) => {
      let hit = 0;
      g.mines[ci].forEach((n, k) => { if (n) others.forEach((o, j) => { if (o) hit += n * o * weight(k + j); }); });
      risk.set(c, Math.min(1, hit / sum));
    });
  });
  // squares that are settled by the numbers alone, before the mine total is considered
  const fixed = new Map();
  for (const g of groups) {
    const ways = g.ways.reduce((a, n) => a + n, 0);
    g.cells.forEach((c, i) => { const hit = g.mines[i].reduce((a, n) => a + n, 0); if (!hit) fixed.set(c, 0); else if (hit === ways) fixed.set(c, 1); });
  }
  return { logTotal: top + Math.log(sum), risk, fixed, outside: rest ? Math.min(1, restMines / sum / rest) : null };
}

// Every move that could have hit a mine. round: { w, h, mines, actions }. pause() lets the page breathe.
async function find(round, pause = () => null) {
  const { w, h, mines, actions } = round, set = new Set(mines), total = mines.length;
  const nums = [...Array(w * h).keys()].map((i) => neighbors(i, w, h).filter((c) => set.has(c)).length);
  const open = new Set(), flags = new Set(), moves = [];
  let skipped = 0, rested = Date.now();
  for (const a of actions) {
    if (a.a === "f") { a.on ? flags.add(a.i) : flags.delete(a.i); continue; }
    if (open.size) {
      const targets = a.a === "c" ? neighbors(a.i, w, h).filter((c) => !open.has(c) && !flags.has(c)) : [a.i];
      try {
        const budget = { nodes: NODE_LIMIT }, now = solve({ w, h, total, nums, open, safe: new Set() }, budget), riskOf = (c) => now.risk.get(c) ?? now.outside;
        let safe = 1 - riskOf(targets[0]);
        if (targets.length > 1) safe = targets.every((c) => riskOf(c) < 1e-9) ? 1 : Math.exp(solve({ w, h, total, nums, open, safe: new Set(targets) }, budget).logTotal - now.logTotal);
        safe = Math.max(0, Math.min(1, safe));
        if (safe < 1 - 1e-9) {
          let best = now.outside ?? 1;
          for (const p of now.risk.values()) best = Math.min(best, p);
          moves.push({ t: a.t, i: a.i, chord: a.a === "c", risk: 1 - safe, best, forced: best > 1e-9, survived: a.hit === undefined,
            // the position as it was: the mine chance of every covered square, and the open numbers
            odds: nums.map((_, c) => (open.has(c) ? null : riskOf(c))), cells: nums.map((v, c) => (open.has(c) ? v : null)), flags: [...flags] });
        }
      } catch (e) { if (!(e instanceof RangeError)) throw e; skipped++; }
    }
    for (const [c] of a.c || []) open.add(c);
    if (Date.now() - rested > 25) { await pause(); rested = Date.now(); }
  }
  return { moves, luck: moves.reduce((p, m) => p * (1 - m.risk), 1), skipped };
}
return { find, solve };
})();
if (typeof module !== "undefined") module.exports = Guesses;
