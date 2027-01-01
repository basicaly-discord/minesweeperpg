"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("restarting the same board is practice: same mines, nothing saved, paid or counted", async () => {
  const S = loadServer(), { u } = addPlayer(S), H = S.handlers;
  H.retry(u); assert.equal(S.games.get(u.id), undefined);
  await H.solo(u, { mode: "beginner" }); H.retry(u); assert.equal(S.games.get(u.id).kind, "solo", "nothing to restart before the first click");
  H.reveal(u, { i: 40 }); const a = S.games.get(u.id), mines = [...a.board.mine].join(); u.streak = 3;
  H.retry(u); let g = S.games.get(u.id); assert.equal(g.kind, "practice"); assert.equal([...g.board.mine].join(), mines); assert.ok(g.open.has(40)); assert.equal(g.status, "ready"); assert.equal(a.status, "abandoned"); assert.equal(u.streak, 0);
  const before = () => JSON.stringify([u.gold, u.xp, u.won, u.played, u.history.length, u.cellsTotal, u.best, u.streak, u.replays.length, Object.values(u.counters || {}).map(({ id, ...c }) => c).filter((c) => Object.keys(c).length)]), was = before();
  H.flag(u, { i: g.board.mine.indexOf(1) }); assert.equal(g.status, "playing"); assert.ok(Date.now() - g.started < 1000);
  for (let i = 0; i < 81; i++) if (!g.board.mine[i]) H.reveal(u, { i }); assert.equal(g.status, "won"); assert.equal(before(), was);
  H.retry(u); g = S.games.get(u.id); H.reveal(u, { i: g.board.mine.indexOf(1) }); assert.equal(g.status, "lost"); assert.equal(before(), was);
  H.retry(u); await H.solo(u, { mode: "beginner" }); assert.equal(S.games.get(u.id).kind, "solo"); assert.equal(before(), was, "leaving practice costs nothing");
});
test("one-try boards cannot be restarted", async () => {
  const S = loadServer(), { u } = addPlayer(S); await S.handlers.daily(u); const g = S.games.get(u.id); S.handlers.retry(u); assert.equal(S.games.get(u.id), g);
});
