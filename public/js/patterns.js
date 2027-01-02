"use strict";
// Why a covered square had to be safe (or a mine): finds the pattern and the numbers behind it.
// cells: the open numbers, null where covered. Flags are ignored, since they are only the player's opinion.
const Patterns = (() => {
  const neighbours = (w, h, i) => {
    const x = i % w, y = (i / w) | 0, out = [];
    for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) if (a !== x || b !== y) out.push(b * w + a);
    return out;
  };
  // can these numbers be satisfied with the square being the opposite? null: too much to try
  function possible(w, h, cells, clues, square, mine, budget = 150000) {
    const rules = clues.map((c) => ({ need: cells[c], left: 0 })), of = new Map();
    clues.forEach((c, k) => neighbours(w, h, c).filter((j) => cells[j] === null).forEach((j) => { rules[k].left++; (of.get(j) || of.set(j, []).get(j)).push(k); }));
    if (!of.has(square)) return true;
    const order = [square, ...[...of.keys()].filter((j) => j !== square).sort((a, b) => of.get(b).length - of.get(a).length || Math.abs(a - square) - Math.abs(b - square))];
    const walk = (n) => {
      if (--budget < 0) return null;
      if (n === order.length) return true;
      for (const v of n ? [0, 1] : [mine ? 0 : 1]) {
        let ok = true; const mineOf = of.get(order[n]);
        for (const k of mineOf) { rules[k].left--; rules[k].need -= v; if (rules[k].need < 0 || rules[k].need > rules[k].left) ok = false; }
        const found = ok ? walk(n + 1) : false;
        for (const k of mineOf) { rules[k].left++; rules[k].need += v; }
        if (found !== false) return found;
      }
      return false;
    };
    return walk(0);
  }

  // what single numbers and pairs of numbers prove, each square with the step that settled it
  function settle(w, h, cells, goal) {
    const why = new Map(), near = (i) => neighbours(w, h, i), isMine = (j) => why.get(j)?.mine === true, known = (j) => why.has(j);
    const mark = (list, step) => { let any = false; for (const j of list) if (!why.has(j)) { why.set(j, step); any = true; } return any; };
    for (let again = true; again && !why.has(goal); ) {
      again = false;
      const clues = new Map();
      for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) continue;
        const all = near(i).filter((j) => cells[j] === null), rest = all.filter((j) => !known(j)), mines = all.filter(isMine), left = cells[i] - mines.length;
        if (!rest.length) continue;
        if (left === 0 || left === rest.length) again = mark(rest, { kind: "one", clues: [i], uses: all.filter(known), mine: left > 0 }) || again;
        else clues.set(i, { i, rest, left, uses: all.filter(known) });
      }
      if (again) continue;
      for (const a of clues.values()) {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const x = (a.i % w) + dx, b = x < 0 || x >= w || (!dx && !dy) ? null : clues.get(a.i + dy * w + dx); if (!b) continue;
          const only = b.rest.filter((j) => !a.rest.includes(j)); if (only.length === b.rest.length || b.left - a.left !== only.length) continue;
          const step = { kind: "two", clues: [a.i, b.i], left: [a.left, b.left], uses: [...new Set([...a.uses, ...b.uses])] };
          again = mark(only, { ...step, mine: true }) || again; again = mark(a.rest.filter((j) => !b.rest.includes(j)), { ...step, mine: false }) || again;
        }
      }
    }
    return why;
  }

  // 1-2-1 and 1-2-2-1 along a wall: the square lies in the row in front of the numbers
  function wall(w, h, cells, why, square, mine) {
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? undefined : y * w + x), sx = square % w, sy = (square / w) | 0;
    const shapes = mine ? [["1-2-1", [1, 2, 1], [0, 2]], ["1-2-2-1", [1, 2, 2, 1], [1, 2]]] : [["1-2-1", [1, 2, 1], [1]], ["1-2-2-1", [1, 2, 2, 1], [0, 3]]];
    for (const [name, values, spots] of shapes) for (const [ax, ay] of [[1, 0], [0, 1]]) for (const side of [1, -1]) for (const spot of spots) {
      const line = values.map((_, k) => at(sx + (k - spot) * ax - side * ay, sy + (k - spot) * ay - side * ax));
      if (line.some((c) => c === undefined || !cells[c])) continue;
      const front = (j) => (ax ? ((j / w) | 0) === sy : j % w === sx), uses = [];
      const fits = line.every((c, k) => {
        const rest = neighbours(w, h, c).filter((j) => cells[j] === null && !front(j)); uses.push(...rest);
        return rest.every((j) => why.has(j)) && cells[c] - rest.filter((j) => why.get(j).mine).length === values[k];
      });
      if (fits) return { name, clues: line, uses: [...new Set(uses)], plain: line.every((c, k) => cells[c] === values[k]) };
    }
    return null;
  }

  // mine: explain that the square is a mine, instead of safe. total: mines on the whole board
  function explain({ w, h, cells, square, mine = false }) {
    const where = (i) => `row ${((i / w) | 0) + 1}, column ${(i % w) + 1}`, result = mine ? "a mine" : "safe", why = settle(w, h, cells, square), step = why.get(square);
    // every number the conclusion rests on, back to the start
    const basis = (clues, uses) => { const all = new Set(clues), seen = new Set(), stack = [...uses]; while (stack.length) { const j = stack.pop(); if (seen.has(j)) continue; seen.add(j); const s = why.get(j); s.clues.forEach((c) => all.add(c)); stack.push(...s.uses); } return [...all]; };
    const done = (name, text, clues, uses = []) => ({ name, text, clues, mines: uses.filter((j) => why.get(j)?.mine), safe: uses.filter((j) => why.get(j)?.mine === false), basis: basis(clues, uses) });
    const line = wall(w, h, cells, why, square, mine);
    if (line) {
      const text = line.name === "1-2-1" ? "The mines are in front of the two 1s, and the square in front of the 2 is safe." : "The mines are in front of the two 2s, and the squares in front of the 1s are safe.";
      return done(line.name, `${line.plain ? "" : `Take away the mines already proved and the numbers read ${line.name}. `}${text}`, line.clues, line.uses);
    }
    if (step && step.mine === mine) {
      const numbers = step.clues.map((c) => cells[c]);
      if (step.kind === "one") {
        const n = numbers[0], c = step.clues[0];
        return mine
          ? done("Full number", `The ${n} at ${where(c)} has only as many covered squares left as it needs mines, so all of them are mines.`, [c], step.uses)
          : done("Finished number", `The ${n} at ${where(c)} already has ${n === 1 ? "its mine" : `all ${n} of its mines`}, so every other square around it is safe.`, [c], step.uses);
      }
      const [a, b] = step.left, name = `${a}-${b}`, reduced = numbers[0] !== a || numbers[1] !== b, [p, q] = step.clues.map(where);
      const start = reduced ? `Take away the mines already proved and the ${numbers[0]} and ${numbers[1]} next to each other read ${name}. ` : "";
      const text = a === b ? `Every square the second number (${q}) can use also touches the first (${p}), and both need ${a}. So the mine${a === 1 ? " is" : "s are"} in the shared squares, and the rest around the first ${result === "safe" ? "are safe" : "follow from that"}.`
        : `The second number (${q}) needs ${b - a} more than the first (${p}), which only fits if its own square${b - a === 1 ? " is a mine" : "s are mines"}. Then the squares only the first one touches are safe.`;
      return done(reduced ? `${name} by reduction` : name, start + text, step.clues, step.uses);
    }
    // no named pattern: the fewest numbers that settle it together
    const all = cells.flatMap((n, i) => (n && neighbours(w, h, i).some((j) => cells[j] === null) ? [i] : [])), far = (c) => Math.max(Math.abs((c % w) - (square % w)), Math.abs(((c / w) | 0) - ((square / w) | 0)));
    let gaveUp = false;
    for (let reach = 2; reach <= 9; reach++) {
      let set = all.filter((c) => far(c) <= reach); const can = possible(w, h, cells, set, square, mine);
      if (can === null) { gaveUp = true; break; }
      if (can) { if (set.length === all.length) break; continue; }
      for (const c of [...set].sort((p, q) => far(q) - far(p))) { const less = set.filter((x) => x !== c); if (possible(w, h, cells, less, square, mine, 40000) === false) set = less; }
      return { name: `Chain of ${set.length} numbers`, text: `No single pattern gives this one. Try it the other way round: if the square were ${mine ? "safe" : "a mine"}, the marked numbers could not all be right.`, clues: set, mines: [], safe: [], basis: set };
    }
    return gaveUp ? { name: "Long chain", text: `It follows from many numbers together, so it was hard to see.`, clues: [], mines: [], safe: [], basis: [] }
      : { name: "Mine counting", text: `The numbers alone do not settle it, but together with how many mines are left, the square had to be ${result}.`, clues: [], mines: [], safe: [], basis: null };
  }
  return { explain, possible };
})();
if (typeof module !== "undefined") module.exports = Patterns;
