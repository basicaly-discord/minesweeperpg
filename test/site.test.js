"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("crypto");
const B = require("../lib/board"), App = require("../lib/app"), Store = require("../lib/store"), { LEVELS } = require("../lib/game");

const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
test("no-guess boards really need no guess, on every level", () => {
  for (const [level, { w, h, m }] of Object.entries(LEVELS)) for (let k = 1; k <= 3; k++) {
    const start = Math.floor(w * h / 2), g = B.noGuess(w, h, m, start, seeded(k * 97));
    assert.ok(g, level); assert.equal(g.mine.reduce((a, b) => a + b), m); assert.equal(g.mine[start], 0); assert.ok(B.solvable(g, start));
  }
});

async function setup() {
  const store = Store.localStore();
  const salt = "abc", old = { id: "old1", name: "Veteran", salt, hash: crypto.scryptSync("secret123", salt, 32).toString("hex"), gold: 500, created: 5 };
  store.data["ms:users"] = { old1: old };
  let now = 1_000_000;
  const app = await App.create(store, { secret: "s", clock: () => now });
  return { store, app, old: JSON.stringify(store.data["ms:users"]), pass: (ms) => (now += ms) };
}
async function win(app, conn, pass, n) {
  await app.handle(conn, { t: "new", n, level: "beginner", mode: "ng", theme: "light" });
  let r = await app.handle(conn, { t: "act", n, a: "o", i: 40, at: 0, path: [[0, 4.5, 4.5, 1], [0, 4.5, 4.5, 0], [0, 4, 4, 0]] });
  for (let i = 0; i < 81 && r.state === "playing"; i++) {
    if (conn.game.board.open[i] || conn.game.board.mine[i]) continue;
    pass(400);
    r = (await app.handle(conn, { t: "act", n, a: "o", i, at: conn.game.last + 400, path: [] })) || r;
  }
  r.saved = await conn.saving;
  return r;
}
test("old accounts sign in, old data is never written, and a win reaches the board, profile and replay", async () => {
  const { app, store, old, pass } = await setup(), conn = { ip: "1.1.1.1" };
  assert.equal((await app.handle(conn, { t: "login", name: "veteran", pass: "nope99" })).t, "error");
  const auth = await app.handle(conn, { t: "login", name: "veteran", pass: "secret123" });
  assert.equal(auth.name, "Veteran");
  assert.equal((await app.handle({ ip: "2" }, { t: "resume", token: auth.token })).name, "Veteran");
  assert.equal((await app.handle(conn, { t: "register", name: "VETERAN", pass: "whatever1" })).t, "error");
  const done = await win(app, conn, pass, 1);
  assert.equal(done.t, "act"); assert.equal(done.state, "won"); assert.ok(done.saved.ranked);
  const top = await app.handle(conn, { t: "leaderboard", level: "beginner", mode: "ng" });
  assert.equal(top.rows[0].name, "Veteran");
  const { replay } = await app.handle(conn, { t: "replay", id: done.saved.id });
  assert.equal(replay.themes[0][1], "light"); assert.deepEqual(replay.path.slice(0, 3), [[0, 4.5, 4.5, 1], [0, 4.5, 4.5, 0], [0, 4, 4, 0]]); assert.equal(replay.mines.length, 10);
  assert.equal((await app.handle(conn, { t: "profile", name: "Veteran" })).stats[0].won, 1);
  assert.equal((await app.handle(conn, { t: "profile", name: "Veteran" })).stats[0].run, done.saved.id);
  assert.equal(JSON.stringify(store.data["ms:users"]), old);
  assert.deepEqual(Object.keys(store.data).filter((k) => !k.startsWith("bv5:")), ["ms:users"]);
});
test("leaving a game half way gives nothing away about its mines", async () => {
  const { app } = await setup(), conn = { ip: "4" }, start = (n) => app.handle(conn, { t: "new", n, level: "expert", mode: "ng", theme: "dark" });
  await start(1); await app.handle(conn, { t: "act", n: 1, a: "o", i: 200, at: 0 });
  assert.deepEqual(Object.keys(await start(2)).sort(), ["h", "mines", "n", "t", "w"]);
});
test("mines are not sent while a game is running, and guests save nothing", async () => {
  const { app, store, pass } = await setup(), conn = { ip: "3" };
  await app.handle(conn, { t: "new", n: 1, level: "expert", mode: "g", theme: "dark" });
  const first = await app.handle(conn, { t: "act", n: 1, a: "o", i: 0, at: 0 });
  assert.equal(first.state, "playing"); assert.equal(first.mines, undefined);
  const done = await win(app, conn, pass, 2);
  assert.equal(done.saved, null); assert.equal(store.data["bv5:runs"], undefined);
});
test("the server serves the page and nothing else from the folder", async (t) => {
  const server = await require("../server").start({}, 0);
  t.after(() => server.close());
  const get = (u) => fetch(`http://127.0.0.1:${server.address().port}${u}`, { redirect: "manual" });
  for (const u of ["/", "/js/app.js", "/img/classic-dark.png", "/img/faces.png", "/sounds/win.mp3", "/sounds/lose.mp3", "/fonts/Tektur-Regular.ttf"]) assert.equal((await get(u)).status, 200, u);
  for (const u of ["/server.js", "/lib/app.js", "/%2e%2e%2fpackage.json"]) assert.equal((await get(u)).status, 302, u);
  assert.ok((await (await get("/")).text()).includes(`BVForge v${require("../package.json").version}`));
});
test("boards made ahead fit the clicked square, mirrored or not, and need no guess", async () => {
  const { Pool } = require("../lib/pool"), pool = new Pool(LEVELS, 4);
  while (pool.ready.beginner.length < 4) await new Promise((r) => setTimeout(r, 20));
  let used = 0;
  for (const start of [0, 8, 40, 72, 80, 13]) { const g = pool.take("beginner", start); if (!g) continue; used++; assert.equal(g.mine.reduce((a, b) => a + b), 10); assert.equal(B.number(g, start), 0); assert.ok(B.solvable(g, start)); }
  assert.ok(used >= 2); await pool.stop();
});
test("a click on a square that has just opened becomes a chord; a flag says what it wants", () => {
  const { Game } = require("../lib/game"), game = new Game("beginner", "ng", "dark", 0); game.act("o", 40, 0, 1);
  const g = game.board, i = g.open.findIndex((o, k) => o && B.number(g, k) === 1), mine = B.around(g, i).find((k) => g.mine[k]);
  assert.equal(game.act("f", mine, 1, 2, 1).on, 1); assert.equal(game.act("f", mine, 1, 2, 1), null); assert.equal(g.flag[mine], 1);
  const r = game.act("o", i, 2, 3); assert.ok(r === null || r.a === "c");
});
test("custom boards: bad sizes are made playable, a win sets the highest difficulty and survives trimming", async () => {
  const { app, pass } = await setup(), conn = { ip: "9" }, D = require("../public/js/difficulty");
  await app.handle(conn, { t: "login", name: "Veteran", pass: "secret123" });
  const odd = await app.handle(conn, { t: "new", n: 1, level: "custom", mode: "g", w: 9999, h: "x", m: -4, theme: "dark" });
  assert.deepEqual([odd.w, odd.h, odd.mines], [50, 16, 1]);
  await app.handle(conn, { t: "new", n: 2, level: "custom", mode: "g", w: 12, h: 10, m: 24, theme: "dark" });
  let r = await app.handle(conn, { t: "act", n: 2, a: "o", i: 0, at: 0, path: [[0, 1, 1, 0], [0, 1, 1, 1], [0, 1, 1, 0]] });
  for (let i = 0; i < 120 && r.state === "playing"; i++) { if (conn.game.board.open[i] || conn.game.board.mine[i]) continue; pass(400); r = (await app.handle(conn, { t: "act", n: 2, a: "o", i, at: conn.game.last + 400 })) || r; }
  const { id } = await conn.saving, want = D.earned(12, 10, 24, conn.game.bbbv());
  for (let n = 3; n < 36; n++) await win(app, conn, pass, n);
  const p = await app.handle(conn, { t: "profile", name: "Veteran" });
  assert.equal(p.hardest.id, id); assert.equal(p.hardest.worth, want); assert.equal(p.hardest.w, 12);
  assert.equal(p.stats.find((s) => s.level === "custom").won, 1);
  assert.equal(await app.handle(conn, { t: "leaderboard", level: "custom", mode: "g" }), null);
});
test("difficulty: standard levels rank in order and a one-click trick board is worth little", () => {
  const D = require("../public/js/difficulty"), s = Object.values(LEVELS).map(({ w, h, m }) => D.score(w, h, m));
  assert.deepEqual(s.map(D.name), ["Easy", "Medium", "Hard"]);
  assert.equal(D.name(D.earned(50, 40, 1000, 3)), "Easy"); assert.match(D.name(D.earned(50, 40, 620, 500)), /Skull/);
});
test("an unranked win is saved with its replay but gives no Elo, leaderboard place, best time or hardest win", async () => {
  const { app, pass } = await setup(), conn = { ip: "8", got: [], push: (m) => conn.got.push(m) }; await app.handle(conn, { t: "login", name: "Veteran", pass: "secret123" });
  const handle = app.handle, off = { handle: (c, m) => handle(c, m.t === "new" ? { ...m, ranked: false } : { ...m, ranked: true }) };
  const done = await win(off, conn, pass, 1); await app.checked(); assert.equal(done.saved.casual, true); assert.equal(done.saved.ranked, false);
  const p = await app.handle(conn, { t: "profile", name: "Veteran" }); assert.equal(p.elo, 100); assert.equal(p.hardest, null); assert.equal(p.stats[0].best, null); assert.equal(p.runs[0].casual, true);
  assert.equal(conn.got.some((m) => m.t === "elo"), false); assert.equal((await app.handle(conn, { t: "leaderboard", level: "beginner", mode: "ng" })).rows.length, 0); assert.equal((await app.handle(conn, { t: "replay", id: done.saved.id })).t, "replay");
  await win(app, conn, pass, 2); await app.checked(); assert.equal(conn.got.at(-1).t === "elo" || conn.got.some((m) => m.t === "elo"), true);
});
