"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ZiNi = require("../public/js/zini.js");

// plays a move list by the rules and reports whether every safe square ended up open
function play(b, moves) {
  const open = new Set(), flags = new Set();
  const reveal = (i) => { if (open.has(i)) return; assert.ok(!b.mine[i], "stepped on a mine"); open.add(i); if (!b.num[i]) b.near[i].forEach(reveal); };
  for (const [type, i] of moves) {
    if (type === "flag") { assert.ok(b.mine[i] && !flags.has(i)); flags.add(i); }
    else if (type === "open") reveal(i);
    else {
      assert.ok(open.has(i) && b.near[i].filter((c) => flags.has(c)).length === b.num[i], "chord without its flags");
      b.near[i].filter((c) => !flags.has(c)).forEach(reveal);
    }
  }
  return open.size === b.size - b.mine.reduce((a, x) => a + x, 0);
}

test("known boards", () => {
  assert.equal(ZiNi.solve(9, 9, []).zini, 1);
  // 3x3 with a mine in the middle: open an edge, flag, chord, chord again, then one click for the last corner
  const ring = ZiNi.solve(3, 3, [4]);
  assert.equal(ring.bv, 8);
  assert.equal(ring.zini, 5);
});

test("every run is legal, clears the board and never beats by cheating", () => {
  let seed = 11;
  const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round++) {
    const w = 5 + rand(12), h = 5 + rand(10), mines = new Set();
    const count = 1 + rand(Math.floor(w * h / 4));
    while (mines.size < count) mines.add(rand(w * h));
    const r = ZiNi.solve(w, h, mines, 5);
    assert.ok(play(r.board, r.best), `round ${round}`);
    assert.ok(r.best.length <= r.zini && r.zini <= r.bv, `round ${round}: ${r.best.length} ${r.zini} ${r.bv}`);
  }
});
