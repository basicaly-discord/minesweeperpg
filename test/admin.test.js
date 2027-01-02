"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("crypto");
const App = require("../lib/app"), Store = require("../lib/store"), { inspect } = require("../lib/watch"), { Game } = require("../lib/game"), B = require("../lib/board");
const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// plays an intermediate board; style decides how the mouse and the clicks behave
function played(style, seed = 5) {
  const rand = seeded(seed), game = new Game("intermediate", "ng", "dark", 0), w = 16; game.made = B.random(16, 16, 40, 136, rand); let now = 1000, x = 8, y = 8;
  const click = (i) => {
    const gap = style === "person" ? 350 + rand() * 900 : style === "fast" ? 45 : 400, t0 = game.last, tx = (i % w) + 0.5, ty = Math.floor(i / w) + 0.5, steps = style === "jump" ? 0 : 12, bend = style === "person" ? 0.3 + rand() * 0.8 : 0;
    const d = Math.hypot(tx - x, ty - y) || 1, path = [];
    for (let k = 1; k <= steps; k++) { const f = k / steps, b = Math.sin(f * Math.PI) * bend; path.push([t0 + gap * f * 0.9, x + (tx - x) * f + ((ty - y) / d) * b, y + (ty - y) * f - ((tx - x) / d) * b, 0]); }
    now += gap; game.move([...path, [t0 + gap, tx, ty, 1]], now); x = tx; y = ty; game.act("o", i, game.started ? t0 + gap : 0, now);
  };
  click(136);
  // a person works near the last click; order matters little to the checks, so squares are taken in a fixed shuffle
  const todo = game.board.mine.flatMap((m, i) => (m ? [] : [i])).map((i) => [rand(), i]).sort((a, b) => a[0] - b[0]);
  for (const [, i] of todo) if (game.state === "playing" && !game.board.open[i]) click(i);
  return { w: 16, h: 16, mines: game.mines(), actions: game.actions, path: game.path, ms: game.ms, won: true, bbbv: game.bbbv() };
}
const kinds = (r) => inspect(r).map((x) => x.kind);
test("the watcher: programs are noticed, a person is not, touch is not blamed for having no route", () => {
  for (let seed = 1; seed <= 40; seed++) assert.deepEqual(kinds(played("person", seed)), []); // the same boards every time
  assert.ok(kinds(played("robot")).includes("route")); assert.ok(kinds(played("robot")).includes("rhythm"));
  assert.ok(kinds(played("jump")).includes("jump")); assert.ok(!kinds({ ...played("jump"), touch: true }).includes("jump"));
  // how many risky squares come up depends on the board, so this looks at several
  const fast = Array.from({ length: 12 }, (_, k) => kinds(played("fast", k + 1))), having = (kind) => fast.filter((f) => f.includes(kind)).length;
  assert.equal(having("speed"), 12); assert.equal(having("3bv"), 12); assert.ok(having("guess") >= 4, `${having("guess")} of 12`);
});

async function setup(check) {
  const store = Store.localStore(), make = (id, name, more) => ({ id, name, salt: "s", hash: crypto.scryptSync("secret123", "s", 32).toString("hex"), created: 1, ...more });
  store.data["ms:users"] = { a: make("a", "X_x"), b: make("b", "Bob"), c: make("c", "OldBan", { bannedUntil: 9e15 }) };
  const before = JSON.stringify(store.data["ms:users"]), app = await App.create(store, { secret: "k", check });
  const join = async (name, ip = name) => { const conn = { ip, got: [], push: (m) => conn.got.push(m) }; conn.reply = await app.handle(conn, { t: "login", name, pass: "secret123" }); return conn; };
  return { app, store, before, join };
}
test("only the existing X_x is an admin, and nobody can register the name", async () => {
  const { app, join } = await setup(), boss = await join("x_X"), bob = await join("Bob");
  assert.equal(boss.reply.admin, true); assert.equal(bob.reply.admin, undefined);
  for (const t of ["admin", "admin_dismiss", "admin_ban", "admin_unban"]) assert.equal(await app.handle(bob, { t, name: "X_x", id: 1 }), null);
  const empty = await App.create(Store.localStore(), { secret: "k" });
  assert.match((await empty.handle({ ip: "1" }, { t: "register", name: "X_X", pass: "secret123" })).text, /reserved/);
});
test("a ban signs the player out, hides them and blocks signing in; unban undoes it; old data is not written", async () => {
  const { app, store, before, join } = await setup(), boss = await join("X_x"), bob = await join("Bob"), token = bob.reply.token;
  const r = await app.handle(boss, { t: "admin_ban", name: "bob", reason: "Bot", days: 7 });
  assert.ok(r.banned.some((b) => b.name === "Bob" && b.reason === "Bot")); assert.equal(bob.user, null); assert.equal(bob.got.at(-1).t, "signedout");
  assert.match((await join("Bob")).reply.text, /banned until .* Reason: Bot/); assert.equal((await app.handle({ ip: "z" }, { t: "resume", token })).t, "signedout");
  assert.equal((await app.handle({ ip: "z" }, { t: "profile", name: "Bob" })).t, "error"); assert.equal((await app.handle(boss, { t: "profile", name: "Bob" })).banned, true);
  assert.match((await app.handle(boss, { t: "admin_ban", name: "X_x" })).text, /admin/);
  await app.handle(boss, { t: "admin_unban", name: "Bob" }); assert.equal((await join("Bob")).reply.t, "auth");
  // a ban from the earlier version can be lifted too, and everything survives a restart
  assert.equal((await join("OldBan")).reply.t, "error"); await app.handle(boss, { t: "admin_unban", name: "OldBan" });
  const again = await App.create(store, { secret: "k" }); assert.equal((await again.handle({ ip: "q" }, { t: "login", name: "OldBan", pass: "secret123" })).t, "auth");
  assert.equal(JSON.stringify(store.data["ms:users"]), before);
});
test("a suspicious game reaches the admin at once and can be dismissed", async () => {
  const { app, join } = await setup(async () => [{ kind: "speed", text: "99 clicks" }]), boss = await join("X_x"), bob = await join("Bob");
  await app.handle(bob, { t: "new", n: 1, level: "beginner", mode: "g", theme: "dark" }); await app.handle(bob, { t: "act", n: 1, a: "o", i: 0, at: 0 });
  await app.handle(bob, { t: "act", n: 1, a: "o", i: bob.game.board.mine.indexOf(1), at: 5 }); const { id } = await bob.saving; await app.checked();
  assert.equal(boss.got.at(-1).t, "alert"); assert.equal(boss.got.at(-1).reports, 1); assert.equal(bob.got.some((m) => m.t === "alert"), false);
  const list = await app.handle(boss, { t: "admin" }); assert.equal(list.reports[0].run.id, id); assert.equal(list.reports[0].name, "Bob");
  assert.equal((await app.handle(boss, { t: "admin_dismiss", id })).reports.length, 0);
});
test("one account for each network, IPv6 blocks included", async () => {
  const { app } = await setup(), reg = (name, ip) => app.handle({ ip }, { t: "register", name, pass: "secret123" });
  assert.equal((await reg("First", "5.5.5.5")).t, "auth"); assert.match((await reg("Second", "5.5.5.5")).text, /already an account/); assert.equal((await reg("Third", "5.5.5.6")).t, "auth");
  assert.equal((await reg("Six", "2001:db8:1:2:aaaa::1")).t, "auth"); assert.equal((await reg("Six2", "2001:db8:1:2:bbbb::9")).t, "error"); assert.equal((await reg("Six3", "2001:db8:1:3::9")).t, "auth");
  const both = await Promise.all([reg("Race1", "7.7.7.7"), reg("Race2", "7.7.7.7")]); assert.equal(both.filter((r) => r.t === "auth").length, 1);
});
const tapping = (n, gap, hold, wobble = 0) => { const rand = seeded(9); let t = 1000; return Array.from({ length: n }, () => [(t += gap * (1 + (rand() - 0.5) * wobble)), hold * (1 + (rand() - 0.5) * wobble), 0]); };
test("auto clickers are noticed by speed, hold or rhythm; a fast person is not", () => {
  const { clicking } = require("../lib/watch"), kinds = (t) => clicking(t).map((x) => x.kind);
  assert.ok(kinds(tapping(60, 50, 1)).includes("clicker")); assert.ok(kinds(tapping(30, 100, 1)).includes("hold")); assert.ok(kinds(tapping(40, 120, 60)).includes("steady"));
  assert.deepEqual(kinds(tapping(200, 110, 70, 0.6)), []); assert.deepEqual(kinds(tapping(200, 400, 5)), []);
});
test("an auto clicker is reported after a quick loss with its replay, and in a game that was left", async () => {
  const { app, join } = await setup(), boss = await join("X_x"), bob = await join("Bob"), start = (n) => app.handle(bob, { t: "new", n, level: "beginner", mode: "g", theme: "dark" });
  await start(1); await app.handle(bob, { t: "act", n: 1, a: "o", i: 0, at: 0 }); await app.handle(bob, { t: "taps", taps: tapping(40, 50, 1) });
  assert.equal(boss.got.length, 0); await app.handle(bob, { t: "act", n: 1, a: "o", i: bob.game.board.mine.indexOf(1), at: 5 });
  const { id } = await bob.saving; await new Promise((r) => setTimeout(r, 20)); await app.checked();
  assert.equal(boss.got.at(-1).t, "alert"); let list = (await app.handle(boss, { t: "admin" })).reports; assert.equal(list.length, 1); assert.equal(list[0].run.id, id);
  await start(2); await app.handle(bob, { t: "act", n: 2, a: "o", i: 0, at: 0 }); await app.handle(bob, { t: "taps", taps: tapping(40, 50, 1) }); await start(3); await app.checked();
  list = (await app.handle(boss, { t: "admin" })).reports; assert.equal(list.length, 2); assert.equal(list[0].alone, true);
});
test("reported times and boards with too little 3BV stay off the leaderboard; dismissing brings the time back", async () => {
  const store = Store.localStore(), run = (id, uid, bbbv) => ({ id, uid, name: uid, level: "beginner", mode: "g", won: true, ranked: true, ms: 5000 + id, bbbv, at: 1 });
  store.data["ms:users"] = Object.fromEntries(["X_x", "Lucky", "Fair", "Sus"].map((n) => [n, { id: n, name: n, salt: "s", hash: crypto.scryptSync("secret123", "s", 32).toString("hex") }]));
  store.data["bv5:runs"] = { 1: run(1, "Lucky", 4), 2: run(2, "Fair", 5), 3: run(3, "Sus", 20) }; store.data["bv5:reports"] = { 3: { id: 3, uid: "Sus", name: "Sus", reasons: [], at: 1 } };
  const app = await App.create(store, { secret: "k" }), boss = { ip: "1" }; await app.handle(boss, { t: "login", name: "X_x", pass: "secret123" });
  const names = async () => (await app.handle({}, { t: "leaderboard", level: "beginner", mode: "g" })).rows.map((r) => r.name);
  assert.deepEqual(await names(), ["Fair"]); assert.equal((await app.handle({}, { t: "profile", name: "Lucky" })).stats.length, 0);
  await app.handle(boss, { t: "admin_dismiss", id: 3 }); assert.deepEqual(await names(), ["Fair", "Sus"]);
});
