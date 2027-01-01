"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
const setup = () => { const S = loadServer(), a = addPlayer(S, "boss").u, b = addPlayer(S, "target").u; a.isAdmin = true; return { S, a, b, tools: (u) => Object.values(S.db.tools).filter((t) => t.owner === u.id) }; };
test("an admin can make any tool; others cannot", () => {
  const { S, a, b, tools } = setup(), msg = { targetId: b.id, type: "detector", rarity: 4, finish: "gilded", wear: "0", serial: "1", wins: "7", tag: "gg", stones: ["ruby", "ruby", "emerald"] };
  S.handlers.admin_give_tool(b, { ...msg, targetId: a.id }); assert.equal(tools(a).length, 0);
  S.handlers.admin_give_tool(a, msg); const [t] = tools(b); assert.deepEqual([t.rarity, t.finish, t.wear, t.serial, t.wins, t.tag, t.stones.length], [4, "gilded", 0, 1, 7, "gg", 3]);
  S.handlers.admin_give_tool(a, msg); assert.equal(tools(b).length, 1, "a serial is not handed out twice");
  S.handlers.admin_give_tool(a, { ...msg, serial: "", wear: "abc" }); S.handlers.admin_give_tool(a, { ...msg, serial: "", rarity: 9 }); assert.equal(tools(b).length, 1);
  S.handlers.admin_give_tool(a, { ...msg, serial: "", copies: "3" }); assert.deepEqual(tools(b).map((x) => x.serial).sort(), [1, 2, 3, 4]);
});
test("reset erases progress and keeps the login", () => {
  const { S, a, b, tools } = setup(); Object.assign(b, { gold: 9999, level: 30, won: 50, owned: ["x"], friends: [a.id] }); S.handlers.admin_give_tool(a, { targetId: b.id, type: "brush", rarity: 0 });
  const keep = [b.id, b.name, b.hash, b.publicId];
  S.handlers.admin_reset_account(a, { targetId: b.id, confirm: "wrong" }); assert.equal(b.level, 30);
  S.handlers.admin_reset_account(b, { targetId: a.id, confirm: a.name }); assert.ok(a.isAdmin);
  S.handlers.admin_reset_account(a, { targetId: b.id, confirm: b.name });
  assert.equal(S.db.users[b.id], b); assert.deepEqual([b.id, b.name, b.hash, b.publicId], keep); assert.deepEqual([b.level, b.won, b.owned, b.history, b.friends], [1, 0, [], [], [a.id]]); assert.equal(b.gold, 425); assert.equal(tools(b).length, 0);
});
