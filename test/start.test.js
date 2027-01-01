"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("flags placed before the first click do not block the first opening", async () => {
  for (const mode of ["beginner", "expert", "ng_beginner"]) {
    const S = loadServer(), { u } = addPlayer(S), H = S.handlers;
    await H.solo(u, { mode }); const g = S.games.get(u.id);
    H.flag(u, { i: 1 }); H.flag(u, { i: g.w }); H.flag(u, { i: g.w + 1 }); assert.equal(g.flags.size, 3);
    H.reveal(u, { i: 0 }); assert.equal(g.flags.size, 0); assert.equal(g.unflagged, true, "so the browser is sent the flags again");
    if (!g.board.num[0]) assert.ok([1, g.w, g.w + 1].every((i) => g.open.has(i)), "a zero opens its neighbours");
  }
});
test("closing the tutorial is saved on the account", () => {
  const S = loadServer(), { u } = addPlayer(S); S.handlers.tutorial_done(u); assert.equal(u.tutorialDone, true);
});
