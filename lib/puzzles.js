"use strict";
// Player-made puzzles. A puzzle is a mine layout plus the squares shown at the start. The numbers are always
// worked out from the mines, so a position that could not happen on a real board cannot be published.
const ZiNi = require("../client/zini");
const { solve } = require("./analysis");
const MAX_SIDE = 16, MIN_SIDE = 4, MAX_PER_USER = 25, MAX_TOTAL = 2000;
const TIERS = ["", "Basic", "Patterns", "Advanced", "Mine counting"];

function parse(msg) {
  const w = Number(msg.w), h = Number(msg.h);
  if (![w, h].every((n) => Number.isInteger(n) && n >= MIN_SIDE && n <= MAX_SIDE)) return { error: `Width and height must be ${MIN_SIDE} to ${MAX_SIDE}.` };
  const cells = (list) => Array.isArray(list) && list.length <= w * h && list.every((i) => Number.isInteger(i) && i >= 0 && i < w * h) ? [...new Set(list)].sort((a, b) => a - b) : null;
  const mines = cells(msg.mines), start = cells(msg.start);
  if (!mines || !start) return { error: "That board could not be read." };
  if (!mines.length) return { error: "Place at least one mine." };
  if (!start.length) return { error: "Mark at least one starting square, so there is something to work from." };
  if (start.some((i) => mines.includes(i))) return { error: "A starting square cannot be a mine." };
  return { w, h, mines, start };
}
const key = (p) => `${p.w}x${p.h}:${p.mines.join()}:${p.start.join()}`;

// Solves the puzzle the way a person would, always using the simplest rule that still works.
// 1 single numbers, 2 comparing two numbers, 3 chains of numbers, 4 using the mines that are left.
function grade({ w, h, mines, start }, limit = 3e6) {
  const b = ZiNi.read(w, h, mines), open = new Set(), known = new Set(), steps = [0, 0, 0, 0, 0], budget = { nodes: limit };
  const reveal = (first) => { const stack = [first]; while (stack.length) { const i = stack.pop(); if (open.has(i)) continue; open.add(i); if (!b.num[i]) stack.push(...b.near[i]); } };
  start.forEach(reveal);
  const goal = b.size - mines.length;
  if (open.size === goal) return { error: "The starting squares already clear the whole board." };
  const learn = (safe, mine) => { const fresh = [...mine].filter((c) => !known.has(c)); fresh.forEach((c) => known.add(c)); [...safe].forEach(reveal); return safe.size + fresh.length > 0; };
  while (open.size < goal) {
    const rules = [];
    for (const i of open) {
      const cells = b.near[i].filter((c) => !open.has(c) && !known.has(c));
      if (cells.length) rules.push({ need: b.num[i] - b.near[i].filter((c) => known.has(c)).length, cells, set: new Set(cells) });
    }
    const safe = new Set(), mine = new Set();
    for (const r of rules) { if (!r.need) r.cells.forEach((c) => safe.add(c)); else if (r.need === r.cells.length) r.cells.forEach((c) => mine.add(c)); }
    if (learn(safe, mine)) { steps[1]++; continue; }
    for (const x of rules) for (const y of rules) {
      if (x === y) continue;
      const onlyY = y.cells.filter((c) => !x.set.has(c));
      // y needs so many more mines than x that everything outside x must be one, and x has none to spare
      if (onlyY.length < y.cells.length && y.need - x.need === onlyY.length) { onlyY.forEach((c) => mine.add(c)); x.cells.filter((c) => !y.set.has(c)).forEach((c) => safe.add(c)); }
    }
    if (learn(safe, mine)) { steps[2]++; continue; }
    let now;
    try { now = solve({ w, h, total: mines.length, nums: b.num, open, safe: new Set() }, budget); }
    catch (e) { if (e instanceof RangeError) return { error: "This board is too tangled to check. Try a smaller one or show more squares." }; throw e; }
    for (const [c, v] of now.fixed) (v ? mine : safe).add(c);
    if (safe.size && learn(safe, mine)) { steps[3]++; continue; }
    for (let c = 0; c < b.size; c++) {
      if (open.has(c)) continue;
      const risk = now.risk.get(c) ?? now.outside;
      if (risk === 0) safe.add(c);
    }
    if (safe.size && learn(safe, new Set())) { steps[4]++; continue; }
    return { error: `This needs a guess. Logic opens ${open.size} of ${goal} safe squares and then stops (shown below).`, stuck: [...open] };
  }
  const level = steps[4] ? 4 : steps[3] ? 3 : steps[2] ? 2 : 1;
  const report = { tier: TIERS[level], steps: steps.slice(1), score: steps[2] + steps[3] * 3 + steps[4] * 4 };
  return level === 1 ? { ...report, error: "It can be solved without guessing, but only needs basic counting. Puzzles must need at least one pattern." } : report;
}

const official = new Map(require("./puzzles-official.json").map((p) => [p.id, { ...p, plays: 0, solves: 0 }]));
module.exports = { parse, grade, key, official, TIERS, MAX_PER_USER, MAX_TOTAL };
