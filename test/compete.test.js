"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Puzzles = require("../lib/puzzles");
const Events = require("../lib/events");
const { loadServer, addPlayer } = require("./helpers");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clear = (S, u, g) => { for (let i = 0; i < g.w * g.h && g.status === "playing"; i++) if (!g.board.mine[i] && !g.open.has(i)) { g.started -= 700; S.handlers.reveal(u, { i }); } };

test("ordinary boards are not redrawn for an easy start, No Guess boards are solvable", () => {
  const S = loadServer(); let zero = 0;
  for (let n = 0; n < 400; n++) { const g = S.makeGame("solo", "expert", 30, 16, 99); S.ensureBoard(g, 200); assert.equal(g.board.mine[200], 0); if (!g.board.num[200]) zero++; }
  // eight random neighbours at 20.6% density leave a blank square about 16% of the time
  assert.ok(zero > 30 && zero < 105, `blank first squares: ${zero} of 400`);
  for (const mode of ["ng_beginner", "ng_intermediate", "ng_expert"]) {
    const M = S.MODES[mode], g = S.makeGame("solo", mode, M.w, M.h, M.m); S.ensureBoard(g, 40);
    assert.equal(g.board.noGuess, true, mode);
  }
});

test("built-in puzzles all pass the same check as player puzzles", () => {
  assert.ok(Puzzles.official.size >= 12);
  for (const p of Puzzles.official.values()) { const r = Puzzles.grade(p); assert.equal(r.error, undefined, p.name); assert.equal(r.tier, p.tier, p.name); }
});

test("puzzles that need a guess, are trivial or are malformed are refused", () => {
  assert.match(Puzzles.grade({ w: 4, h: 4, mines: [0], start: [15] }).error, /already clear|basic counting/);
  // a mine in one of two covered corners, seen only by numbers that touch both
  assert.match(Puzzles.grade({ w: 5, h: 4, mines: [0, 5, 10, 15, 2], start: [19] }).error || "", /guess|basic|clear/);
  assert.ok(Puzzles.parse({ w: 99, h: 4, mines: [1], start: [2] }).error);
  assert.ok(Puzzles.parse({ w: 5, h: 5, mines: [1], start: [1] }).error);
  assert.ok(Puzzles.parse({ w: 5, h: 5, mines: "x", start: [1] }).error);
});

test("publishing, solving once for XP, and deleting a puzzle", async () => {
  const S = loadServer(), a = addPlayer(S, "maker"), b = addPlayer(S, "solver"), src = [...Puzzles.official.values()][0];
  const flip = (i) => Math.floor(i / src.w) * src.w + (src.w - 1 - (i % src.w)); // mirrored, so it is a new puzzle
  S.handlers.puzzle_check(a.u, { w: src.w, h: src.h, mines: src.mines.map(flip), start: src.start.map(flip), name: "Mirror", publish: true });
  const id = a.out.filter((m) => m.t === "puzzle_report").pop().published; assert.ok(id);
  const before = b.u.xp + b.u.level * 1000;
  for (let round = 0; round < 2; round++) { await S.handlers.puzzle_play(b.u, { id }); const g = S.games.get(b.u.id); assert.equal(g.status, "playing"); clear(S, b.u, g); assert.equal(g.status, "won"); }
  const wins = b.out.filter((m) => m.t === "win_popup");
  assert.ok(wins[0].gains.xp > 0); assert.equal(wins[1].gains.xp, 0); assert.ok(b.u.xp + b.u.level * 1000 > before);
  S.handlers.puzzle_list(b.u); assert.equal(b.out.pop().list.find((p) => p.id === id).solves, 1);
  S.handlers.puzzle_delete(b.u, { id }); assert.ok(S.db.puzzles[id]);
  S.handlers.puzzle_delete(a.u, { id }); assert.equal(S.db.puzzles[id], undefined);
});

test("event boards: same for everyone, one try, ranked, hidden until played, paid once", async () => {
  const S = loadServer(), a = addPlayer(S, "first"), b = addPlayer(S, "second");
  await S.handlers.event_play(a.u, { n: 0 }); const ga = S.games.get(a.u.id); assert.equal(ga.board.noGuess, true);
  clear(S, a.u, ga); assert.equal(ga.status, "won"); assert.equal(a.u.event.boards[0].status, "Won");
  await S.handlers.event_play(a.u, { n: 0 }); assert.match(a.out.pop().text, /one try/);
  await S.handlers.game_get(b.u, { id: ga.gameId }); assert.match(b.out.pop().text, /hidden/);
  await S.handlers.analyze(b.u, { id: ga.gameId }); assert.ok(b.out.pop().error);
  await S.handlers.event_play(b.u, { n: 0 }); const gb = S.games.get(b.u.id); assert.deepEqual([...gb.board.mine], [...ga.board.mine]);
  S.handlers.reveal(b.u, { i: gb.board.mine.findIndex(Boolean) }); assert.equal(b.u.event.boards[0].status, "Lost");
  S.handlers.compete(a.u); const c = a.out.pop(); assert.equal(c.me.place, 1); assert.equal(c.entrants, 1);
  // next week
  const gold = a.u.gold; a.u.event.week = b.u.event.week = Events.previous(a.u.event.week);
  S.handlers.compete(a.u); S.handlers.compete(a.u); await sleep(5);
  assert.equal(a.u.gold, gold + 30); assert.deepEqual(a.u.medals, [1, 0, 0]); assert.equal(a.u.event, null);
});

test("event standings put boards cleared before the score", () => {
  const user = (id, ...times) => ({ id, event: { boards: Object.fromEntries(times.map((t, i) => [i, { status: "Won", time: t, clicks: t }])) } });
  const rows = Events.standings("w4", [user("quick", 5), user("slow", 50, 60), user("tie", 60, 50), { id: "none", event: { boards: { 0: { status: "Lost" } } } }]);
  assert.deepEqual(rows.map((r) => [r.id, r.place]), [["slow", 1], ["tie", 1], ["quick", 3]]);
});
