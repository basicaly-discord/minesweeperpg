"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("crypto"), fs = require("fs");
const Flairs = require("../public/js/flairs"), App = require("../lib/app"), Store = require("../lib/store"), { pack } = require("../lib/game");
const earn = (run, more) => Flairs.earned({ run: { level: "expert", won: true, ranked: true, ms: 90000, ...run }, numbers: [], wins: 1, peak: 100, efficiency: 0.8, worth: 1000, ...more });
test("flairs follow their own descriptions", () => {
  assert.deepEqual(earn({}, {}), ["exp", "e100"]); assert.ok(earn({ ms: 59000 }).includes("e60")); assert.deepEqual(earn({ ranked: false }), []); assert.deepEqual(earn({ won: false, ranked: false }, { numbers: [1, 5] }), ["n1", "n5"]);
  assert.deepEqual(earn({ level: "custom", ranked: false, won: false }, { numbers: [7, 8] }), []); assert.ok(earn({}, { efficiency: 1 }).includes("eff")); assert.ok(earn({}, { flip: true }).includes("luck")); assert.ok(earn({}, { wins: 100 }).includes("w100"));
  assert.ok(earn({ level: "custom" }, { worth: 12000 }).includes("skull")); assert.deepEqual(Flairs.best(["n1", "w10", "n3"]), ["w10"]); assert.equal(new Set(Flairs.LIST.map((f) => f.id)).size, Flairs.LIST.length);
});
test("flairs come from new and earlier games, can be chosen, and not from a reported game until it is cleared", async () => {
  const store = Store.localStore(); let sus = false, now = 1e6;
  store.data["ms:users"] = Object.fromEntries(["X_x", "Bob"].map((n) => [n, { id: n, name: n, salt: "s", hash: crypto.scryptSync("secret123", "s", 32).toString("hex") }]));
  store.data["bv5:seq"] = 5; store.data["bv5:runs"] = { 5: { id: 5, uid: "Bob", name: "Bob", level: "beginner", mode: "g", won: false, ranked: false, ms: 900, bbbv: 9, at: 1 } };
  store.data["bv5:replays"] = { 5: { id: 5, w: 9, h: 9, mines: [0], themes: [[0, "dark"]], ms: 900, actions: [{ t: 0, a: "o", i: 9, c: [[9, 4]] }], path: pack([[0, 1, 1, 0]]) } };
  const options = { secret: "k", clock: () => now, check: async () => (sus ? [{ kind: "speed", text: "fast" }] : []) }, app = await App.create(store, options), wait = async () => { await app.checked(); await app.checked(); };
  const join = async (name) => { const c = { ip: name, got: [], push: (m) => c.got.push(m) }; await app.handle(c, { t: "login", name, pass: "secret123" }); return c; }, bob = await join("Bob"), boss = await join("X_x"); await wait();
  const mine = async () => (await app.handle(bob, { t: "profile", name: "Bob" })).flairs; assert.deepEqual(Object.keys((await mine()).got), ["n4"]); assert.deepEqual((await mine()).worn, ["legacy", "n4"]);
  const lose = async (n) => { await app.handle(bob, { t: "new", n, level: "beginner", mode: "ng", theme: "dark" }); await app.handle(bob, { t: "act", n, a: "o", i: 40, at: 0 }); now += 900; await app.handle(bob, { t: "act", n, a: "o", i: bob.game.board.mine.indexOf(1), at: 900 }); await bob.saving; await wait(); };
  sus = true; await lose(1); assert.deepEqual(Object.keys((await mine()).got), ["n4"]);
  const { id } = (await app.handle(boss, { t: "admin" })).reports[0]; await app.handle(boss, { t: "admin_dismiss", id }); await wait(); assert.ok((await mine()).got.n1);
  assert.ok(bob.got.some((m) => m.t === "flair" && m.ids.includes("n1")));
  assert.deepEqual((await app.handle(bob, { t: "wear", ids: ["n1", "n8", "n1", 7, "__proto__", "n4"] })).ids, ["legacy", "n1"]); assert.deepEqual((await app.handle(bob, { t: "wear", ids: ["legacy"] })).ids, ["legacy"]); assert.equal(Object.keys((await mine()).got).includes("legacy"), false);
  await app.handle({ ip: "n" }, { t: "register", name: "Newbie", pass: "secret123" }); assert.deepEqual((await app.handle({}, { t: "profile", name: "Newbie" })).flairs.worn, []);
  assert.equal(await app.handle({ ip: "g" }, { t: "wear", ids: ["n1"] }), null);
});
