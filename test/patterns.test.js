"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const P = require("../public/js/patterns"), B = require("../lib/board"), { LEVELS } = require("../lib/game"), Elo = require("../lib/elo");
const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const read = (...rows) => ({ w: rows[0].length, h: rows.length, cells: rows.join("").split("").map((c) => (c === "#" ? null : Number(c))) });
test("the classic patterns get their names", () => {
  const name = (b, square, mine) => P.explain({ ...b, square, mine }).name;
  assert.equal(name(read("#####", "01210"), 2), "1-2-1"); assert.equal(name(read("#####", "01210"), 1, true), "1-2-1");
  assert.equal(name(read("######", "012210"), 1), "1-2-2-1"); assert.equal(name(read("######", "012210"), 2, true), "1-2-2-1");
  assert.equal(name(read("####", "11##", "00##"), 2), "1-1"); // the first 1 sees two squares, both shared with the second
  assert.equal(name(read("#1#", "111", "000"), 2).length > 0, true);
});
test("every explanation is a real proof, and agrees with where the mines are", () => {
  const names = {}; let count = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const { w, h, m } = LEVELS[seed % 2 ? "expert" : "intermediate"], rand = seeded(seed * 7), g = B.random(w, h, m, Math.floor((w * h) / 2 + w / 2), rand); B.reveal(g, Math.floor((w * h) / 2 + w / 2));
    for (let step = 0; step < 25; step++) {
      const left = g.open.flatMap((o, i) => (!o && !g.mine[i] ? [i] : [])); if (!left.length) break;
      const edge = left.filter((i) => B.around(g, i).some((j) => g.open[j])), cells = g.open.map((o, i) => (o ? B.number(g, i) : null));
      for (const mine of [false, true]) for (const square of (mine ? g.mine.flatMap((x, i) => (x && B.around(g, i).some((j) => g.open[j]) ? [i] : [])) : edge).slice(0, 6)) {
        const all = cells.flatMap((n, i) => (n ? [i] : [])).filter((c) => Math.abs((c % w) - (square % w)) <= 4 && Math.abs(Math.floor(c / w) - Math.floor(square / w)) <= 4);
        if (P.possible(w, h, cells, all, square, mine, 30000) !== false) continue; // not provable nearby: nothing to explain
        const e = P.explain({ w, h, cells, square, mine }); count++; names[e.name.replace(/\d+ numbers/, "n")] = (names[e.name.replace(/\d+ numbers/, "n")] || 0) + 1;
        if (e.basis?.length) assert.equal(P.possible(w, h, cells, e.basis, square, mine, 3e6), false, `${e.name} at ${square}`);
        for (const j of e.mines) assert.ok(g.mine[j]); for (const j of e.safe) assert.ok(!g.mine[j]); assert.ok(e.clues.every((c) => cells[c]));
      }
      const pick = edge.length ? edge : left; B.reveal(g, pick[Math.floor(rand() * pick.length)]);
    }
  }
  console.log(count, "explained:", JSON.stringify(names)); assert.ok(count > 300);
});
test("elo points at the move, so the page can draw the position", () => {
  const actions = [{ t: 0, a: "o", i: 5, c: [[5, 0], [6, 1]] }, { t: 1, a: "f", i: 0, on: 1 }, { t: 9, a: "o", i: 2, hit: 2 }], g = { k: 2, t: 9, i: 2, risk: 0.3, best: 0, kind: "avoidable", spot: 8, lost: true };
  const r = { ...LEVELS.expert, level: "expert", won: false, ranked: false, bbbv: 100, ms: 9000, mines: Array.from({ length: 99 }, (_, i) => i), actions, path: [] };
  assert.deepEqual(Elo.score(r, 500, { guesses: [g] }).lines[0][2], { k: 2, i: 2, spot: 8, mine: false, lost: true });
});
