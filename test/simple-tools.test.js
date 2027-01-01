"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers"), T = require("../lib/tools");
const setup = () => {
  const S = loadServer(), { u } = addPlayer(S, "smith"); Object.assign(u, { gold: 9999, iron: 999 });
  const make = (type = "trowel", rarity = 0) => S.Room.make(u, { type, rarity, finish: "plain", wear: 0.3 }, "test");
  return { S, u, make };
};
test("upgrading stops at level 5 and charges each time", () => {
  const { S, u, make } = setup(), t = make(), base = T.power(t);
  for (let n = 0; n < 7; n++) S.handlers.tool_upgrade(u, { id: t.id });
  assert.equal(t.fx.level, 5); assert.equal(u.gold, 9999 - 1500); assert.equal(u.iron, 999 - 120); assert.ok(Math.abs(T.power(t) - base * 1.25) < 0.02);
});
test("chosen tools show on the profile, and only your own", () => {
  const { S, u, make } = setup(), t = make("brush", 2), other = addPlayer(S, "thief").u;
  S.handlers.tool_display(u, { id: t.id }); S.handlers.tool_display(other, { id: t.id });
  assert.deepEqual(u.display, [t.id]); assert.equal(other.display, undefined);
  S.handlers.tool_display(u, { id: t.id }); assert.deepEqual(u.display, []);
});
test("the fresh start keeps trowels, sets the rest aside once and erases nothing", () => {
  const { S, u, make } = setup(), trowel = make(), brush = make("brush", 4);
  trowel.fx = { stack: 2, temper: 3 }; u.equip = [trowel.id, brush.id]; S.Room.market().wiped = undefined;
  assert.deepEqual(S.Room.freshStart(), { removed: 1, kept: 1 });
  assert.equal(brush.owner, ""); assert.equal(brush.wipedFrom, u.id); assert.ok(S.db.tools[brush.id]);
  assert.deepEqual(u.equip, [trowel.id]); assert.equal(trowel.fx, undefined); assert.equal(u.stones.emerald, 2); assert.equal(u.gold, 9999);
  const later = make("probe", 1); assert.equal(S.Room.freshStart(), null); assert.equal(later.owner, u.id);
});
