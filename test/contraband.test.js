"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("crypto");
const { loadServer, addPlayer } = require("./helpers"), T = require("../lib/tools"), D = require("../client/difficulty");
test("only hard custom boards over 100 squares qualify", () => {
  assert.equal(D.contraband(10, 10, 80), false, "100 squares is not bigger than 100");
  assert.equal(D.contraband(30, 16, 99), false, "Expert is not hard enough");
  assert.equal(D.contraband(30, 16, 150), true);
});
test("the wrench never comes from ordinary rolls, and beats a Legendary", () => {
  for (let n = 0; n < 2000; n++) { const t = T.roll(Math.random, { min: n % 2 ? 2 : 0 }); assert.ok(t.type !== "wrench" && t.rarity < 5); }
  const wrench = { type: "wrench", rarity: 5, finish: "plain", wear: 0, stones: [] }, trowel = { ...wrench, type: "trowel", rarity: 4 };
  assert.ok(T.power(wrench) > T.power(trowel)); assert.deepEqual([T.bonuses([wrench]).gold, T.bonuses([wrench]).xp], [75, 75]);
});
test("a lucky roll makes one, and admins cannot make impossible mixes", () => {
  const S = loadServer(), { u } = addPlayer(S, "finder"), real = crypto.randomInt;
  crypto.randomInt = () => 2 ** 39; try { assert.equal(S.Room.onHardWin(u, 0.1), null); } finally { crypto.randomInt = real; }
  crypto.randomInt = () => 0; try { assert.equal(S.Room.onHardWin(u, 0.1).name, "Golden Wrench"); } finally { crypto.randomInt = real; }
  assert.ok(S.Room.grant(u, { type: "wrench", rarity: 2 }, "a").error); assert.ok(S.Room.grant(u, { type: "trowel", rarity: 5 }, "a").error);
  assert.ok(!S.Room.grant(u, { type: "wrench", rarity: 5 }, "a").error);
});
