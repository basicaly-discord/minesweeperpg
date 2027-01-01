"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const Runs = require("../lib/runs"), { loadServer, addPlayer, startServer, register, sleep } = require("./helpers");
const taps = (times, lag) => times.map((t) => (lag ? lag(t) : [t, t, 0]));

test("bursts and machine rhythm are caught", () => {
  // run #937: one click, ten seconds of nothing, then 18 moves in 0.38s
  const run937 = [0, ...Array.from({ length: 18 }, (_, i) => 10000 + i * 21)];
  assert.match(Runs.tooFast(taps(run937)), /18 moves in 0\.36s/);
  assert.ok(Runs.tooFast(taps([0, 1, 2, 3, 4])), "a tiny board played at once");
  assert.ok(Runs.tooFast(taps(Array.from({ length: 30 }, (_, i) => i * 150 + (i % 3)))), "every 150ms on the dot");
  // silent for ten seconds, but the browser times are bunched as well, or missing
  assert.ok(Runs.tooFast(run937.map((t) => [t, t, t >= 10000 ? 10000 : 0]))); assert.ok(Runs.tooFast(run937.map((t) => [t, NaN, 10000])));
  // spread browser times without the silence that real lag has
  assert.ok(Runs.tooFast(run937.map((t, i) => [t, i * 500, 700])));
});
test("fast people and bad connections are fine", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let game = 0; game < 300; game++) { let t = 0; assert.equal(Runs.tooFast(taps(Array.from({ length: 150 }, () => (t += 50 + rnd() * 110)))), "", "about 9.5 moves a second"); }
  assert.equal(Runs.tooFast(taps([0, 40, 80, 120, 600, 640, 690, 740, 1300])), "", "short flurries of flags and chords");
  // the line froze for 2s while the player kept clicking at 6 a second; everything lands together
  const real = Array.from({ length: 30 }, (_, i) => i * 160 + Math.round(rnd() * 60));
  const lag = (t) => (t > 2000 && t < 4000 ? [4000 + (t - 2000) / 100, t, 2000] : [t, t, 0]);
  assert.equal(Runs.tooFast(taps(real, lag)), "");
  assert.equal(Runs.tooFast([]), ""); assert.equal(Runs.tooFast(undefined), "");
});
test("a scripted solo win earns nothing, a normal one does", () => {
  for (const fast of [true, false]) {
    const S = loadServer(), a = addPlayer(S, "aaa").u, g = (kind) => ({ ...S.makeGame(kind, "beginner", 9, 9, 10), gameId: 5 });
    const clicks = Array.from({ length: 12 }, (_, i) => (fast ? [9000 + i * 20, 9000 + i * 20, 0] : [i * 300 + (i % 4) * 90, i * 300, 0]));
    const p = g("solo"); S.ensureBoard(p, 40); p.taps = clicks; p.started = Date.now() - 20000; p.clicks = 12; p.kind = "solo"; a.xp = 0; a.level = 1;
    S.finishSolo(a, p, true); assert.equal(a.won, fast ? 0 : 1); assert.equal(a.history[0].verified, !fast); assert.equal(!!a.best.beginner, !fast); assert.equal(a.xp > 0, !fast);
    assert.equal(S.db.modLog.some((l) => l.action === "FAST_MOVES"), fast);
  }
});
const scripted = Array.from({ length: 12 }, (_, i) => [9000 + i * 20, 9000 + i * 20, 0]), human = Array.from({ length: 12 }, (_, i) => [i * 300 + (i % 4) * 90, i * 300, 0]);
test("a scripted duel changes no rating, score or wallet", async () => {
  for (const fast of [true, false]) {
    const S = loadServer(), a = addPlayer(S, "aaa").u, b = addPlayer(S, "bbb").u;
    await S.startDuel(a.id, b.id, "beginner"); S.games.get(a.id).taps = fast ? scripted : human;
    const before = [a.elo, b.elo, a.gold, a.iron, a.duelsWon, b.duelsLost].join(); S.endDuel(S.duels.get(a.id), a.id, "aaa cleared the board");
    assert.equal([a.elo, b.elo, a.gold, a.iron, a.duelsWon, b.duelsLost].join() === before, fast); assert.equal(S.games.get(a.id).status, "won");
  }
});
test("a scripted dungeon floor pays nothing and the run leaves the rankings", async () => {
  for (const fast of [true, false]) {
    const S = loadServer(), a = addPlayer(S, "aaa").u; await S.handlers.dungeon(a, { difficulty: "normal" });
    const run = S.runs.get(a.id); S.ensureBoard(run.game, 0); run.game.taps = fast ? scripted : human; run.game.started = Date.now() - 20000; run.goal = null;
    const gold = a.gold, xp = a.xp, deepest = a.deepest; S.floorCleared(a, run);
    assert.equal(a.gold === gold && a.xp === xp, fast); assert.equal(a.deepest > deepest, !fast); assert.equal(!!run.assisted, fast);
  }
});
test("over a real connection, a script's win does not count", async () => {
  const srv = await startServer();
  try {
    const me = await register(srv.port, "scripter"); me.c.send({ t: "puzzle_list" });
    const list = (await me.c.next("puzzles")).list, id = list[0].id;
    me.c.send({ t: "puzzle_play", id }); const first = await me.c.next("game"); assert.equal(first.kind, "puzzle");
    const P = require("../lib/puzzles").official.get(id) || [...require("../lib/puzzles").official.values()].find((p) => p.id === id);
    await sleep(400); let at = 1;
    for (let i = 0; i < P.w * P.h; i++) if (!P.mines.includes(i)) me.c.send({ t: "reveal", i, at: at++ });
    const win = await me.c.next("win_popup"); assert.match(win.note, /No person can click/); assert.equal(win.gains.xp, 0);
  } finally { await srv.stop(); }
});
