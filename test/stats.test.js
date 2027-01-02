"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
global.ZiNi = require("../public/js/zini.js");
const Guesses = require("../public/js/guesses.js"), Stats = require("../public/js/stats.js"), { Game, LEVELS } = require("../lib/game"), B = require("../lib/board");

// clears a board square by square through the real game
function played(level, mode) {
  const game = new Game(level, mode, "dark", 0), { w, h } = LEVELS[level]; let now = 1000;
  const go = (a, i) => { now += 300; const x = (i % w) + 0.5, y = Math.floor(i / w) + 0.5, t = game.started ? game.last + 300 : 0; const r = game.act(a, i, t, now); game.move([[t, x, y, 1], [t + 1, x, y, 0]], now + 2); return r; };
  go("o", Math.floor((w * h) / 2)); go("f", game.board.mine.indexOf(1));
  for (let i = 0; i < w * h && game.state === "playing"; i++) if (!game.board.open[i] && !game.board.mine[i]) go("o", i);
  return { game, round: { w, h, mines: game.mines(), actions: game.actions, path: game.path, ms: game.ms, won: true } };
}
test("stats agree with the server's own 3BV, and a win solves all of it", () => {
  for (const level of Object.keys(LEVELS)) {
    const { game, round } = played(level, "g"), m = Stats.measure(round);
    assert.equal(m.bbbv, game.bbbv()); assert.equal(m.done, m.bbbv); assert.equal(m.opened, m.safe);
    assert.equal(m.flags, 1); assert.equal(m.wrong, 0); assert.equal(m.clicks, round.actions.length); assert.equal(m.counts.reduce((a, b) => a + b), m.safe);
    const z = ZiNi.solve(round.w, round.h, round.mines, 5); assert.ok(z.best.length <= z.zini && z.zini <= z.bv && z.human <= z.bv);
  }
});
test("a 50/50 is one forced guess, and a safe move is none", async () => {
  // 3x1: the middle shows 1, with a mine on one side
  const r = await Guesses.find({ w: 3, h: 1, mines: [2], actions: [{ t: 0, a: "o", i: 1, c: [[1, 1]] }, { t: 5, a: "o", i: 0, c: [[0, 0]] }] });
  assert.equal(r.moves.length, 1); assert.equal(r.moves[0].forced, true); assert.ok(Math.abs(r.luck - 0.5) < 1e-9);
  const s = await Guesses.find({ w: 3, h: 1, mines: [0, 2], actions: [{ t: 0, a: "o", i: 1, c: [[1, 2]] }] });
  assert.equal(s.moves.length, 0);
});
test("classic boards keep only the first square safe; no-guess boards open up", () => {
  let numbers = 0;
  for (let k = 0; k < 40; k++) { const g = B.random(30, 16, 99, 200, Math.random, false); assert.equal(g.mine[200], 0); assert.equal(g.mine.reduce((a, b) => a + b), 99); if (B.number(g, 200)) numbers++; }
  assert.ok(numbers > 10);
  assert.equal(B.number(B.random(30, 16, 99, 200), 200), 0);
});
test("every term on the panel has its explanation", () => {
  const source = require("fs").readFileSync(require.resolve("../public/js/stats.js"), "utf8");
  for (const [, term] of source.matchAll(/\["([A-Z0-9][^"]*)", /g)) assert.ok(Stats.TIPS[term], term);
});
