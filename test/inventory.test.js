"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
const setup = () => {
  const S = loadServer(), a = addPlayer(S, "boss"), b = addPlayer(S, "target").u; a.u.isAdmin = true;
  const t = S.Room.make(b, { type: "trowel", rarity: 1, finish: "plain", wear: 0.5 }, "test"); b.equip = [t.id];
  const edit = (who, extra) => S.handlers.admin_inventory_edit(who, { targetId: b.id, ...extra });
  return { S, a, b, t, edit };
};
const spec = (t, over) => ({ action: "tool", toolId: t.id, type: t.type, rarity: String(t.rarity), finish: t.finish, wear: "0.5", wins: "0", stack: "0", stones: [], ...over });
test("an admin sees and changes an inventory; others cannot", () => {
  const { S, a, b, t, edit } = setup();
  S.handlers.admin_inventory(a.u, { targetId: b.id });
  assert.equal(a.out.filter((m) => m.t === "inventory").at(-1).tools.length, 1);
  edit(b, { action: "set", field: "gold", value: "999999" }); assert.notEqual(b.gold, 999999);
  for (const [field, value] of [["gold", "5"], ["stone:topaz", "7"], ["gear:vest", "5"], ["radar", "2"]]) edit(a.u, { action: "set", field, value });
  assert.deepEqual([b.gold, b.stones.topaz, b.gear.vest, b.radar], [5, 7, 5, 2]);
  edit(a.u, { action: "set", field: "gear:vest", value: "9" }); edit(a.u, { action: "set", field: "hash", value: "1" }); edit(a.u, { action: "set", field: "gold", value: "-1" });
  assert.deepEqual([b.gear.vest, b.gold], [5, 5]); assert.notEqual(b.hash, 1);
  b.owned = ["x"]; edit(a.u, { action: "unown", key: "x" }); assert.deepEqual(b.owned, []);
});
test("tools can be edited and removed", () => {
  const { S, a, t, b, edit } = setup(), serial = t.serial;
  edit(a.u, spec(t, { rarity: "4", finish: "gilded", wear: "0", stack: "6", stones: ["ruby", "ruby"] }));
  assert.deepEqual([t.rarity, t.finish, t.wear, t.best, t.fx.stack, t.stones.length], [4, "gilded", 0, 0, 6, 2]);
  assert.ok(t.serial >= 1 && serial >= 1); assert.deepEqual(b.equip, []);
  edit(a.u, spec(t, { stack: "50" })); assert.equal(t.fx.stack, 6);
  edit(a.u, { action: "tool", toolId: t.id, remove: true }); assert.equal(S.db.tools[t.id], undefined);
});
test("a claimed admin cannot edit a configured one", () => {
  const S = loadServer({ ADMIN_USERS: "chief" }), chief = addPlayer(S, "chief").u, other = addPlayer(S, "other").u; other.isAdmin = true;
  S.handlers.admin_inventory_edit(other, { targetId: chief.id, action: "set", field: "gold", value: "1" }); assert.notEqual(chief.gold, 1);
});
