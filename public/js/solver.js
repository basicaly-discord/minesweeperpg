"use strict";
// What can be proved on a board, and by which technique. Used by the game and by the tests.
// A game is { w, h, mine: [0/1], open: [0/1] }; `known` is a set of squares already proven to be mines.
const Solver = (() => {
  const ORDER = ["clear", "count", "1221", "121", "11", "12", "reduce", "overlap", "chain"];
  const around = (g, i) => {
    const x = i % g.w, y = (i / g.w) | 0, out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = x + dx, b = y + dy;
      if ((dx || dy) && a >= 0 && b >= 0 && a < g.w && b < g.h) out.push(b * g.w + a);
    }
    return out;
  };
  const number = (g, i) => around(g, i).reduce((n, j) => n + g.mine[j], 0);
  // an open number: what is still hidden beside it and how many mines are left among those
  function look(g, i, known) {
    const near = around(g, i), n = number(g, i);
    return { i, n, left: n - near.filter((j) => known.has(j)).length, hidden: near.filter((j) => !g.open[j] && !known.has(j)) };
  }

  // one round of deductions from what is on screen right now
  function deduce(g, known = new Set(), deep = true) {
    const out = [], seen = new Map();
    for (let i = 0; i < g.open.length; i++) if (g.open[i]) { const c = look(g, i, known); if (c.hidden.length) seen.set(i, c); }
    const add = (id, from, safe, mines) => { if (safe.length || mines.length) out.push({ id, from, safe, mines }); };
    for (const c of seen.values()) {
      if (c.left === 0) add("clear", [c.i], c.hidden, []);
      else if (c.left === c.hidden.length) add("count", [c.i], [], c.hidden);
    }
    // straight lines of numbers with all their hidden squares on one side: 1-2-1 and 1-2-2-1
    for (const [id, want] of [["1221", [1, 2, 2, 1]], ["121", [1, 2, 1]]]) {
      for (const c of seen.values()) for (const [step, sides] of [[[1, 0], [[0, 1], [0, -1]]], [[0, 1], [[1, 0], [-1, 0]]]]) {
        const x = c.i % g.w, y = (c.i / g.w) | 0;
        const at = (dx, dy) => (dx >= 0 && dy >= 0 && dx < g.w && dy < g.h ? dy * g.w + dx : -1);
        const line = want.map((_, k) => seen.get(at(x + step[0] * k, y + step[1] * k)));
        if (line.some((d, k) => !d || d.left !== want[k])) continue;
        for (const [sx, sy] of sides) {
          const front = want.map((_, k) => at(x + step[0] * k + sx, y + step[1] * k + sy));
          const fits = line.every((d, k) => {
            const mine = front.filter((_, j) => Math.abs(j - k) <= 1);
            return d.hidden.length === mine.length && mine.every((m) => d.hidden.includes(m));
          });
          if (!fits) continue;
          const mines = id === "121" ? [front[0], front[2]] : [front[1], front[2]];
          add(id, line.map((d) => d.i), front.filter((f) => !mines.includes(f)), mines);
        }
      }
    }
    // pairs: one number's hidden squares compared with another's
    for (const a of seen.values()) for (const b of seen.values()) {
      if (a === b) continue;
      const dx = Math.abs((a.i % g.w) - (b.i % g.w)), dy = Math.abs(((a.i / g.w) | 0) - ((b.i / g.w) | 0));
      if (dx > 2 || dy > 2) continue;
      const onlyB = b.hidden.filter((j) => !a.hidden.includes(j)), onlyA = a.hidden.filter((j) => !b.hidden.includes(j));
      if (onlyB.length === b.hidden.length) continue; // nothing shared
      if (b.left - a.left !== onlyB.length) continue;
      const beside = dx + dy === 1, reduced = a.n !== a.left || b.n !== b.left;
      let id = "overlap";
      if (beside && a.left === 1 && b.left === 1 && !onlyB.length) id = "11";
      else if (beside && a.left === 1 && b.left === 2 && onlyB.length === 1) id = "12";
      if (id !== "overlap" && reduced) id = "reduce";
      add(id, [a.i, b.i], onlyA, onlyB);
    }
    if (deep) {
      const e = enumerate([...seen.values()]);
      add("chain", e.from, e.safe, e.mines);
    }
    return out.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  }

  // tries every way of placing mines beside the numbers, one connected group at a time
  function enumerate(clues) {
    const safe = [], mines = [], from = [], left = new Set(clues);
    while (left.size) {
      const group = [left.values().next().value], cells = new Set(group[0].hidden);
      left.delete(group[0]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const c of left) if (c.hidden.some((j) => cells.has(j))) { group.push(c); left.delete(c); c.hidden.forEach((j) => cells.add(j)); grew = true; }
      }
      const list = [...cells];
      if (list.length > 40) continue;
      const of = list.map((j) => group.map((c, k) => (c.hidden.includes(j) ? k : -1)).filter((k) => k >= 0));
      const placed = group.map(() => 0), open = group.map((c) => c.hidden.length), value = [], can = list.map(() => [false, false]);
      let steps = 0;
      (function go(n) {
        if (++steps > 200000) return;
        if (n === list.length) { value.forEach((v, k) => (can[k][v] = true)); return; }
        for (const v of [0, 1]) {
          let ok = true;
          for (const k of of[n]) { placed[k] += v; open[k]--; if (placed[k] > group[k].left || placed[k] + open[k] < group[k].left) ok = false; }
          if (ok) { value[n] = v; go(n + 1); }
          for (const k of of[n]) { placed[k] -= v; open[k]++; }
        }
      })(0);
      if (steps > 200000) continue;
      list.forEach((j, k) => { if (!can[k][1]) safe.push(j); else if (!can[k][0]) mines.push(j); });
      from.push(...group.map((c) => c.i));
    }
    return { safe, mines, from };
  }

  // the simplest technique that proves this square, looking a few proven mines ahead
  function explain(g, cell, flags = new Set()) {
    const known = new Set(flags);
    for (let depth = 0; depth < 8; depth++) {
      const found = deduce(g, known);
      const hit = found.find((d) => d.safe.includes(cell) || d.mines.includes(cell));
      if (hit) return { ...hit, mine: hit.mines.includes(cell) };
      const more = found.flatMap((d) => d.mines).filter((m) => !known.has(m));
      if (!more.length) return null;
      more.forEach((m) => known.add(m));
    }
    return null;
  }

  function reveal(g, i) {
    const stack = [i];
    while (stack.length) {
      const j = stack.pop();
      if (g.open[j] || g.mine[j]) continue;
      g.open[j] = 1;
      if (!number(g, j)) stack.push(...around(g, j));
    }
  }

  // a random board with the first click opening space
  function random(w, h, mines, start, rand = Math.random) {
    const g = { w, h, start, mine: Array(w * h).fill(0), open: Array(w * h).fill(0) };
    const keep = new Set([start, ...around(g, start)]), free = [];
    for (let i = 0; i < w * h; i++) if (!keep.has(i)) free.push(i);
    for (let m = 0; m < mines; m++) { const k = m + Math.floor(rand() * (free.length - m)); [free[m], free[k]] = [free[k], free[m]]; g.mine[free[m]] = 1; }
    return g;
  }

  // plays the board by logic alone; says whether it can be finished and where each technique was needed
  function solve(g) {
    const play = { ...g, open: Array(g.w * g.h).fill(0) }, known = new Set(), needed = new Map();
    reveal(play, g.start);
    const safeTotal = g.mine.filter((m) => !m).length;
    for (;;) {
      if (play.open.filter(Boolean).length === safeTotal) return { solved: true, needed };
      let found = deduce(play, known, false);
      let easy = found.filter((d) => d.id === "clear" || d.id === "count");
      if (!easy.length) {
        if (!found.length) found = deduce(play, known, true);
        if (!found.length) return { solved: false, needed };
        for (const d of found) if (!needed.has(d.id)) needed.set(d.id, { open: [...play.open], known: [...known] });
        easy = [found[0]];
      }
      for (const d of easy) { d.mines.forEach((m) => known.add(m)); d.safe.forEach((s) => reveal(play, s)); }
    }
  }

  // a line pattern is rare by luck, so its mines are laid out somewhere and the rest stays random
  function plant(g, want, rand) {
    const front = { 121: [1, 0, 1], 1221: [0, 1, 1, 0] }[want];
    if (!front) return g;
    const k = front.length, turn = Math.floor(rand() * 4), long = turn % 2 ? g.h : g.w, short = turn % 2 ? g.w : g.h;
    const along = 1 + Math.floor(rand() * Math.max(1, long - k - 1)), row = rand() < 0.5 ? 0 : Math.floor(rand() * (short - 3));
    const at = (a, d) => { const r = turn < 2 ? row + d : short - 1 - row - d; return a < 0 || a >= long || r < 0 || r >= short ? -1 : turn % 2 ? a * g.w + r : r * g.w + a; };
    for (let a = -1; a <= k; a++) for (let d = 0; d < 3; d++) {
      const i = at(along + a, d); if (i < 0 || i === g.start) continue;
      g.mine[i] = d === 0 && front[a] ? 1 : 0;
    }
    return g;
  }

  // a no-guess board that needs the technique, or null when this batch of tries found none
  function generate(w, h, mines, want, tries = 60, rand = Math.random) {
    for (let t = 0; t < tries; t++) {
      const start = Math.floor(rand() * w * h), g = plant(random(w, h, mines, start, rand), want, rand), r = solve(g);
      if (r.solved && (!want || want === "clear" || want === "count" || r.needed.has(want))) return { game: g, moment: want ? r.needed.get(want) : null };
    }
    return null;
  }
  return { around, number, deduce, explain, reveal, random, solve, generate, ORDER };
})();
if (typeof module !== "undefined") module.exports = Solver;
