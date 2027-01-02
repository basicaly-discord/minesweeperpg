"use strict";
// Boards: numbers, opening, and a logic solver used to make boards that never need a guess.
const around = (g, i) => {
  const x = i % g.w, y = (i / g.w) | 0, out = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const a = x + dx, b = y + dy;
    if ((dx || dy) && a >= 0 && b >= 0 && a < g.w && b < g.h) out.push(b * g.w + a);
  }
  return out;
};
const number = (g, i) => around(g, i).reduce((n, j) => n + g.mine[j], 0);

// opens a square and everything an empty one leads to; returns what was newly opened
function reveal(g, i) {
  const stack = [i], opened = [];
  while (stack.length) {
    const j = stack.pop();
    if (g.open[j] || g.flag[j]) continue;
    g.open[j] = 1; opened.push(j);
    if (!g.mine[j] && !number(g, j)) stack.push(...around(g, j));
  }
  return opened;
}

// a random board whose first square is never a mine; roomy boards also keep the squares around it clear
function random(w, h, mines, start, rand = Math.random, roomy = true) {
  const g = { w, h, mine: Array(w * h).fill(0), open: Array(w * h).fill(0), flag: Array(w * h).fill(0) };
  const keep = new Set(roomy ? [start, ...around(g, start)] : [start]), free = [];
  for (let i = 0; i < w * h; i++) if (!keep.has(i)) free.push(i);
  for (let m = 0; m < mines; m++) { const k = m + Math.floor(rand() * (free.length - m)); [free[m], free[k]] = [free[k], free[m]]; g.mine[free[m]] = 1; }
  return g;
}

/* ---------- the solver ---------- */
// what the open numbers prove: one number alone, then two compared, then every arrangement of a group
function deduce(g, open, known) {
  const clues = [], safe = new Set(), mines = new Set();
  for (let i = 0; i < open.length; i++) {
    if (!open[i]) continue;
    const near = around(g, i), hidden = near.filter((j) => !open[j] && !known.has(j));
    if (hidden.length) clues.push({ i, hidden, left: number(g, i) - near.filter((j) => known.has(j)).length });
  }
  for (const c of clues) {
    if (!c.left) c.hidden.forEach((j) => safe.add(j));
    else if (c.left === c.hidden.length) c.hidden.forEach((j) => mines.add(j));
  }
  if (safe.size || mines.size) return { safe, mines };
  for (const a of clues) for (const b of clues) {
    if (a === b) continue;
    const onlyB = b.hidden.filter((j) => !a.hidden.includes(j));
    if (onlyB.length === b.hidden.length || b.left - a.left !== onlyB.length) continue;
    onlyB.forEach((j) => mines.add(j)); a.hidden.filter((j) => !b.hidden.includes(j)).forEach((j) => safe.add(j));
  }
  if (safe.size || mines.size) return { safe, mines };
  const left = new Set(clues);
  while (left.size) {
    const group = [left.values().next().value], cells = new Set(group[0].hidden);
    left.delete(group[0]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of left) if (c.hidden.some((j) => cells.has(j))) { group.push(c); left.delete(c); c.hidden.forEach((j) => cells.add(j)); grew = true; }
    }
    const list = [...cells];
    if (list.length > 30) continue;
    const of = list.map((j) => group.map((c, k) => (c.hidden.includes(j) ? k : -1)).filter((k) => k >= 0));
    const placed = group.map(() => 0), room = group.map((c) => c.hidden.length), value = [], can = list.map(() => [false, false]);
    let steps = 0;
    (function go(n) {
      if (++steps > 60000) return;
      if (n === list.length) { value.forEach((v, k) => (can[k][v] = true)); return; }
      for (const v of [0, 1]) {
        let ok = true;
        for (const k of of[n]) { placed[k] += v; room[k]--; if (placed[k] > group[k].left || placed[k] + room[k] < group[k].left) ok = false; }
        if (ok) { value[n] = v; go(n + 1); }
        for (const k of of[n]) { placed[k] -= v; room[k]++; }
      }
    })(0);
    if (steps <= 60000) list.forEach((j, k) => { if (!can[k][1]) safe.add(j); else if (!can[k][0]) mines.add(j); });
  }
  return { safe, mines };
}

// can the board be finished from this square by logic alone?
function solvable(g, start) {
  const play = { ...g, open: Array(g.w * g.h).fill(0), flag: Array(g.w * g.h).fill(0) }, known = new Set();
  let opened = reveal(play, start).length;
  const goal = g.w * g.h - g.mine.reduce((a, b) => a + b, 0);
  while (opened < goal) {
    const { safe, mines } = deduce(play, play.open, known);
    const before = known.size, was = opened;
    mines.forEach((j) => known.add(j));
    safe.forEach((j) => (opened += reveal(play, j).length));
    if (known.size === before && opened === was) return false;
  }
  return true;
}

// a no-guess board for this first square; gives up after a few seconds rather than hang the server
function noGuess(w, h, mines, start, rand = Math.random, limit = 4000) {
  for (const until = Date.now() + limit; Date.now() < until; ) {
    const g = random(w, h, mines, start, rand);
    if (solvable(g, start)) return g;
  }
  return null;
}
module.exports = { around, number, reveal, random, solvable, noGuess };
