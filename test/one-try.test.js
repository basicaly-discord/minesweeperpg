"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("a play-again click from the previous board does not give up an event or daily board", async () => {
  for (const [kind, start] of [["event", (H, u) => H.event_play(u, { n: 0 })], ["daily", (H, u) => H.daily(u)]]) {
    const S = loadServer(), { u } = addPlayer(S), H = S.handlers;
    await start(H, u); const g = S.games.get(u.id);
    await H.solo(u, { mode: "beginner", seen: "solo" }); assert.equal(S.games.get(u.id), g); assert.equal(g.status, "playing");
    await H.solo(u, { mode: "beginner", seen: kind }); assert.equal(S.games.get(u.id).kind, "solo", "leaving on purpose still works"); assert.equal(g.status, "abandoned");
  }
});
