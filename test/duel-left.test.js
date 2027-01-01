"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("wear typed loosely is accepted", () => {
  const S = loadServer(), a = addPlayer(S, "boss").u, b = addPlayer(S, "target").u; a.isAdmin = true;
  for (const wear of ["1", "50", "0,5"]) S.handlers.admin_give_tool(a, { targetId: b.id, type: "probe", rarity: 1, wear, best: "0.99" });
  assert.deepEqual(Object.values(S.db.tools).map((t) => t.wear), [0.999, 0.999, 0.5]);
});
test("an opponent leaving a duel does not break the board state of the one who stays", async () => {
  const S = loadServer(), a = addPlayer(S, "one").u, b = addPlayer(S, "two").u;
  await S.handlers.queue(a, { mode: "beginner" }); await S.handlers.queue(b, { mode: "beginner" });
  await S.handlers.solo(b, { mode: "beginner" }); S.games.delete(b.id);
  assert.doesNotThrow(() => S.sendDuel(S.duels.get(a.id)));
});
