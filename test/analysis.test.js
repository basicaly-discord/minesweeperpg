"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyze, solve } = require("../lib/analysis");
const Difficulty = require("../client/difficulty");
const { loadServer, addPlayer } = require("./helpers");

test("a 50/50 is reported as one forced guess", () => {
  // 3x1 strip: the middle shows 1, one mine on either side
  const r = analyze({ w: 3, h: 1, m: 1, nums: [0, 1, 0], frames: [[0, [1], [], [], 1, "reveal"], [5, [0], [], [], 0, "reveal"]] });
  assert.equal(r.guesses.length, 1);
  assert.ok(Math.abs(r.guesses[0].risk - 0.5) < 1e-9);
  assert.equal(r.guesses[0].forced, true);
  assert.ok(Math.abs(r.winChance - 0.5) < 1e-9);
});

test("probabilities match brute force on small random boards", () => {
  let seed = 7;
  const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const around = (i, w, h) => [...Array(w * h).keys()].filter((c) => c !== i && Math.abs(c % w - i % w) <= 1 && Math.abs(Math.floor(c / w) - Math.floor(i / w)) <= 1);
  for (let round = 0; round < 40; round++) {
    const w = 4, h = 4, total = 3 + rand(4), mine = new Set();
    while (mine.size < total) mine.add(rand(16));
    const nums = [...Array(16).keys()].map((i) => around(i, w, h).filter((c) => mine.has(c)).length);
    const open = new Set([...Array(16).keys()].filter((i) => !mine.has(i) && rand(3) === 0));
    const fits = [];
    for (let bits = 0; bits < 65536; bits++) {
      const set = [...Array(16).keys()].filter((i) => bits >> i & 1);
      if (set.length === total && set.every((i) => !open.has(i)) && [...open].every((i) => around(i, w, h).filter((c) => bits >> c & 1).length === nums[i])) fits.push(bits);
    }
    const res = solve({ w, h, total, nums, open, safe: new Set() }, { nodes: 1e6 });
    for (let i = 0; i < 16; i++) if (!open.has(i)) {
      const exact = fits.filter((b) => b >> i & 1).length / fits.length;
      assert.ok(Math.abs((res.risk.get(i) ?? res.outside) - exact) < 1e-9, `round ${round} square ${i}`);
    }
  }
});

test("difficulty tiers, skulls above 10000, and custom wins pay", async () => {
  assert.equal(Difficulty.name(Difficulty.score(9, 9, 10)), "Easy");
  assert.equal(Difficulty.name(Difficulty.score(30, 16, 99)), "Hard");
  assert.match(Difficulty.name(10000), /☠/);
  assert.doesNotMatch(Difficulty.name(9999), /☠/);
  const S = loadServer(), { u, out } = addPlayer(S, "custom");
  const g = S.makeGame("solo", "custom", 16, 16, 50); g.gameId = 99; S.games.set(u.id, g);
  S.handlers.reveal(u, { i: 0 });
  const gold = u.gold;
  for (let i = 0; i < 256 && g.status === "playing"; i++) if (!g.board.mine[i] && !g.open.has(i)) { g.started -= 500; S.handlers.reveal(u, { i }); }
  assert.equal(g.status, "won");
  assert.equal(u.gold - gold, Math.max(1, Math.floor(Difficulty.reward(16, 16, 50).gold * 0.12)));
  await S.handlers.analyze(u, { id: 99 });
  const report = out.filter((m) => m.t === "analysis").pop();
  assert.ok(report.winChance >= 0 && report.winChance <= 1);
});

test("the move that hit the mine is in the report", async () => {
  const S = loadServer(), { u, out } = addPlayer(S, "loser");
  const g = S.makeGame("solo", "custom", 9, 9, 10); g.gameId = 7; S.games.set(u.id, g);
  S.handlers.reveal(u, { i: 0 });
  g.started -= 500;
  S.handlers.reveal(u, { i: g.board.mine.findIndex(Boolean) });
  assert.equal(g.status, "lost");
  await S.handlers.analyze(u, { id: 7 });
  const report = out.filter((m) => m.t === "analysis").pop();
  assert.equal(report.guesses.at(-1).survived, false);
});
