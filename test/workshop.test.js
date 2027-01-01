"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers"), T = require("../lib/tools");
const setup = () => {
  const S = loadServer(), a = addPlayer(S, "smith"), u = a.u;
  Object.assign(u, { gold: 99999, iron: 9999, gems: 999, level: 10, stones: { emerald: 20, ruby: 1 } });
  const make = (rarity = 0, type = "trowel") => { const t = S.Room.make(u, { type, rarity, finish: "plain", wear: 0.3 }, "test"); t.freeAt = 0; return t; };
  const work = (t, what, donor) => { S.handlers.tool_work(u, { id: t.id, what, donor }); return a.out.filter((m) => m.t === "tool_say").at(-1)?.text; };
  return { S, u, make, work };
};
test("upgrades apply, stop at their limits and charge only when they work", () => {
  const { u, make, work } = setup(), t = make(0), base = T.power(t);
  for (let n = 0; n < 5; n++) work(t, "temper");
  assert.ok(Math.abs(T.power(t) - base * 1.25) < 0.02);
  const gold = u.gold; assert.match(work(t, "temper"), /Fully/); assert.equal(u.gold, gold);
  for (let n = 0; n < 3; n++) work(t, "reinforce"); assert.ok(Math.abs(T.wearRate(t) - 0.4) < 1e-9);
  work(t, "restore"); assert.equal(t.wear, 0.25);
  work(t, "plate"); work(t, "plate"); work(t, "plate"); assert.equal(t.finish, "gilded"); assert.match(work(t, "plate"), /cannot/);
  for (let n = 0; n < 4; n++) work(t, "stack"); assert.equal(t.fx.stack, T.STACK_MAX[0]); assert.equal(u.stones.emerald, 18);
});
test("drilling adds a socket and a stone comes back unbroken", () => {
  const { S, u, make, work } = setup(), t = make(0);
  work(t, "drill"); S.handlers.tool_socket(u, { id: t.id, stone: "ruby" }); assert.deepEqual(t.stones, ["ruby"]); assert.equal(u.stones.ruby, 0);
  work(t, "extract"); assert.deepEqual(t.stones, []); assert.equal(u.stones.ruby, 1); assert.match(work(t, "drill"), /No room/);
});
test("a locked tool is safe, and upgrades move only from a spare of the same kind", () => {
  const { S, make, u, work } = setup(), keep = make(0), spare = make(0), other = make(0, "brush");
  work(spare, "temper"); work(spare, "lock");
  S.handlers.tool_scrap(u, { id: spare.id }); S.handlers.market_sell(u, { id: spare.id, price: 10 });
  assert.ok(S.db.tools[spare.id] && !spare.listing); assert.match(work(keep, "transfer", spare.id), /Needs/);
  work(spare, "lock"); assert.match(work(keep, "transfer", other.id), /Pick/); work(keep, "transfer", spare.id);
  assert.equal(keep.fx.temper, 1); assert.equal(S.db.tools[spare.id], undefined);
});
test("mastery, matched sets and effects left over from the old Workshop", () => {
  const { make } = setup(), a = make(1), b = make(1, "brush"), c = make(1, "shovel"), plain = T.power(a);
  a.fx = { cursed: true, over: 5, fed: 5 }; assert.equal(T.power(a), plain); assert.equal(T.wearRate(a), 1);
  a.wins = 500; assert.equal(T.mastery(a), 6);
  assert.ok(T.bonuses([a, b, c]).xp > T.power(b)); assert.equal(T.bonuses([a, b]).xp, T.power(b));
});
test("only the owner can work on a tool", () => {
  const { S, make } = setup(), t = make(0), thief = addPlayer(S, "thief").u; thief.gold = 999; thief.iron = 99;
  S.handlers.tool_work(thief, { id: t.id, what: "temper" }); assert.equal(t.fx, undefined); assert.equal(thief.gold, 999);
});
