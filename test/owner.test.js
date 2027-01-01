"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("only an MrMCC account that already existed becomes owner, once", () => {
  const S = loadServer(), late = addPlayer(S, "MrMCC").u; late.created = Date.UTC(2027, 1, 1);
  assert.equal(S.grantOwner(late), false); assert.equal(late.isAdmin, false);
  late.created = Date.UTC(2026, 11, 1); assert.equal(S.grantOwner(late), true); assert.ok(late.isAdmin && late.isOwner);
  late.isAdmin = false; assert.equal(S.grantOwner(late), false); assert.equal(late.isAdmin, false, "a demotion sticks");
});
test("owner powers are for the owner only", () => {
  const S = loadServer(), o = addPlayer(S, "MrMCC").u, admin = addPlayer(S, "helper").u, p = addPlayer(S, "player").u;
  o.created = 0; S.grantOwner(o); admin.isAdmin = true;
  S.handlers.admin_owner(admin, { targetId: p.id, action: "level", amount: 50 }); assert.equal(p.level, 1);
  S.handlers.admin_owner(o, { targetId: p.id, action: "level", amount: 50 }); assert.equal(p.level, 50);
  for (const action of ["stones", "charms", "gear", "unlock"]) S.handlers.admin_owner(o, { targetId: o.id, action, amount: 3 });
  assert.equal(o.stones.emerald, 3); assert.equal(o.radar, 3); assert.equal(o.gear.vest, 5); assert.ok(o.owned.length && o.ach.length);
  assert.ok(S.adminRank(o) > S.adminRank(admin));
});
