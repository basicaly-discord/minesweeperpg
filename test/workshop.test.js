"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers"), T = require("../lib/tools");
const setup = () => {
  const S = loadServer(), a = addPlayer(S, "smith"), u = a.u;
  Object.assign(u, { gold: 9999, iron: 999, gems: 999, stones: { emerald: 20, topaz: 1 } });
  const make = (rarity = 0) => S.Room.make(u, { type: "trowel", rarity, finish: "plain", wear: 0.3 }, "test");
  const work = (t, what, food) => { S.handlers.tool_work(u, { id: t.id, what, food }); return a.out.filter((m) => m.t === "tool_say").at(-1)?.text; };
  return { S, u, make, work };
};
test("emeralds stack up to the limit for the rarity", () => {
  const { u, make, work } = setup(), t = make(1);
  for (let n = 0; n < 5; n++) work(t, "stack");
  assert.equal(t.fx.stack, T.STACK_MAX[1]); assert.equal(u.stones.emerald, 20 - T.STACK_MAX[1]);
  assert.equal(T.bonuses([t]).luck, T.STACK_MAX[1] * T.STACK_LUCK);
});
test("every Workshop action does something and is charged once", () => {
  const { S, u, make, work } = setup(), t = make(4), food = make(0);
  for (const what of ["polish", "overclock", "lightning", "curse", "oil", "rune", "dip", "mutate", "talk", "dig"]) assert.ok(work(t, what), what);
  assert.ok(T.strength(t, Date.UTC(2027, 0, 1, 12)) > 4); assert.equal(u.stones.topaz, 0); assert.ok(t.fx.rune && t.fx.cursed && t.finish !== "plain" && t.type !== "trowel");
  assert.match(work(t, "dig"), /already/); assert.match(work(t, "awaken"), /needs/); t.wins = 100; work(t, "awaken"); assert.ok(t.fx.awake);
  work(t, "uncurse"); assert.ok(!t.fx.cursed);
  work(t, "feed", food.id); assert.equal(t.fx.fed, 1); assert.equal(S.db.tools[food.id], undefined);
  const gold = u.gold; assert.match(work(t, "polish"), /already/); assert.equal(u.gold, gold);
  assert.match(work(t, "feed", t.id), /spare/);
});
test("timed effects wear off with wins and oil stops wear", () => {
  const { S, u, make, work } = setup(), t = make(0); u.equip = [t.id];
  work(t, "oil"); work(t, "lightning");
  const wear = t.wear; S.Room.onWin(u, "beginner", { gold: 1, xp: 10 });
  assert.equal(t.wear, wear); assert.equal(t.fx.charge, 0); assert.equal(t.fx.oil, 19);
});
test("only the owner can work on a tool", () => {
  const { S, make } = setup(), t = make(0), other = addPlayer(S, "thief").u; other.gold = 999;
  S.handlers.tool_work(other, { id: t.id, what: "polish" }); assert.equal(t.fx, undefined); assert.equal(other.gold, 999);
});
