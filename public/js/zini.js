"use strict";
// ZiNi: the clicks needed to clear a board when flags and chords are used well.
// Shared by the server (run results) and the browser (calculator).
const ZiNi = (() => {
  function read(w, h, mines) {
    const size = w * h, mine = new Uint8Array(size);
    for (const i of mines) if (i >= 0 && i < size) mine[i] = 1;
    const near = [], num = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      const x = i % w, y = Math.floor(i / w), list = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) list.push(ny * w + nx);
      }
      near.push(list);
      num[i] = list.reduce((n, c) => n + mine[c], 0);
    }
    // 3BV units: each opening is one, and so is each number that no opening reveals
    const unit = new Int32Array(size).fill(-1), units = [];
    for (let i = 0; i < size; i++) {
      if (mine[i] || num[i] || unit[i] >= 0) continue;
      const id = units.push(i) - 1, stack = [i];
      unit[i] = id;
      while (stack.length) for (const c of near[stack.pop()]) if (!num[c] && unit[c] < 0) { unit[c] = id; stack.push(c); }
    }
    for (let i = 0; i < size; i++) if (!mine[i] && num[i] && !near[i].some((c) => !mine[c] && !num[c])) unit[i] = units.push(i) - 1;
    // which units a chord on each square would solve
    const touches = near.map((list, i) => (mine[i] || !num[i] ? [] : [...new Set(list.map((c) => unit[c]).filter((u) => u >= 0))]));
    return { w, h, size, mine, num, near, unit, units, touches };
  }

  // One greedy run. `random` (0..1 generator) varies ties and sometimes takes a slightly worse chord.
  function run(b, random, openingsFirst) {
    const open = new Uint8Array(b.size), flag = new Uint8Array(b.size), done = new Uint8Array(b.units.length), moves = [];
    const reveal = (start) => {
      const stack = [start];
      while (stack.length) {
        const i = stack.pop();
        if (open[i] || b.mine[i]) continue;
        open[i] = 1;
        if (b.unit[i] >= 0) done[b.unit[i]] = 1;
        if (!b.num[i]) stack.push(...b.near[i]);
      }
    };
    const floor = random && random() < 0.5 ? 1 : 0, slack = random ? random() * 0.3 : 0;
    const value = (i) => {
      let solved = 0, cost = 1;
      for (const u of b.touches[i]) if (!done[u]) solved++;
      for (const c of b.near[i]) if (b.mine[c] && !flag[c]) cost++;
      if (!open[i]) { cost++; if (b.unit[i] >= 0 && b.units[b.unit[i]] === i) solved++; }
      return solved - cost;
    };
    if (openingsFirst) b.units.forEach((cell) => { if (!b.num[cell]) { moves.push(["open", cell]); reveal(cell); } });
    for (;;) {
      let best = -1, top = -Infinity, second = -1, ties = 0;
      for (let i = 0; i < b.size; i++) {
        if (b.mine[i] || !b.num[i] || !b.near[i].some((c) => !b.mine[c] && !open[c])) continue;
        const v = value(i);
        if (v > top) { second = best; top = v; best = i; ties = 1; }
        else if (v === top && random && random() < 1 / ++ties) best = i;
      }
      if (best < 0 || top < floor) break;
      if (second >= 0 && slack && random() < slack && value(second) >= floor) best = second;
      if (!open[best]) { moves.push(["open", best]); reveal(best); }
      for (const c of b.near[best]) if (b.mine[c] && !flag[c]) { flag[c] = 1; moves.push(["flag", c]); }
      moves.push(["chord", best]);
      for (const c of b.near[best]) reveal(c);
    }
    b.units.forEach((cell, u) => { if (!done[u]) { moves.push(["open", cell]); reveal(cell); } });
    return moves;
  }

  // ms = how long to keep looking for a shorter run than the standard one
  function solve(w, h, mines, ms = 0) {
    const b = read(w, h, mines), standard = run(b);
    let best = standard, seed = 1, tries = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const end = Date.now() + ms; ms && Date.now() < end; tries++) {
      const next = run(b, random);
      if (next.length < best.length) best = next;
    }
    const human = run(b, null, true);
    return { bv: b.units.length, zini: standard.length, human: human.length, best, tries, board: b };
  }
  const around = (i, w, h) => { const x = i % w, out = []; for (let n = -1; n <= 1; n++) for (let d = -1; d <= 1; d++) { const c = i + n * w + d; if ((n || d) && x + d >= 0 && x + d < w && c >= 0 && c < w * h) out.push(c); } return out; };
  return { read, solve, around };
})();
if (typeof module !== "undefined") module.exports = ZiNi;
