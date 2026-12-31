"use strict";
// These tests start the real server and talk to it over WebSocket, the way the game does.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), net = require("net"), path = require("path");
const { startServer, connect, register, login, freshIp, sleep, tmpDir } = require("./helpers");

const ENV = { ADMIN_USERS: "root", ADMIN_SECRET: "test-admin-secret" };
let srv;
test.before(async () => { srv = await startServer({ env: ENV }); });
test.after(async () => { await srv?.stop(); });

const unique = (p) => p + Math.random().toString(36).slice(2, 8);
async function everythingSeen(clients) { return JSON.stringify(clients.flatMap((c) => c.inbox)); }

/* ---------------- accounts and sessions ---------------- */
test("registration: validation, duplicates (any case), and the two-accounts-per-network rule", async () => {
  const ip = freshIp(), name = unique("Reg");
  const a = await register(srv.port, name, "secret123", ip);
  assert.ok(a.token && a.token.includes("."), "a session token is issued");
  const c = await connect(srv.port, freshIp());
  c.send({ t: "register", name: name.toUpperCase(), pass: "secret123" });
  assert.match((await c.next("toast")).text, /taken/);
  c.send({ t: "register", name: "x", pass: "secret123" }); assert.match((await c.next("toast")).text, /Name:/);
  c.send({ t: "register", name: unique("Short"), pass: "123" }); assert.match((await c.next("toast")).text, /6 characters/);
  c.send({ t: "register", name: "bad<name>", pass: "secret123" }); assert.match((await c.next("toast")).text, /Name:/);
  await register(srv.port, unique("Net"), "secret123", ip);
  const third = await connect(srv.port, ip);
  third.send({ t: "register", name: unique("Third"), pass: "secret123" });
  assert.match((await third.next("toast")).text, /limit of 2 accounts/);
  [a.c, c, third].forEach((x) => x.close());
});

test("registration race: two simultaneous sign-ups for one name create exactly one account", async () => {
  const name = unique("Race");
  const [x, y] = await Promise.all([connect(srv.port, freshIp()), connect(srv.port, freshIp())]);
  x.send({ t: "register", name, pass: "secret123" }); y.send({ t: "register", name, pass: "secret123" });
  const results = await Promise.all([x.next((m) => m.t === "auth" || m.t === "toast"), y.next((m) => m.t === "auth" || m.t === "toast")]);
  assert.equal(results.filter((r) => r.t === "auth").length, 1);
  assert.equal(results.filter((r) => r.t === "toast" && /taken/.test(r.text)).length, 1);
  x.close(); y.close();
});

test("login, wrong password, and session restoration", async () => {
  const name = unique("Sess"), ip = freshIp();
  const reg = await register(srv.port, name, "secret123", ip); reg.c.close();
  const bad = await login(srv.port, name, "wrongpass", freshIp());
  assert.match(bad.r.text, /Wrong name or password/); bad.c.close();
  const ok = await login(srv.port, name.toLowerCase(), "secret123", freshIp());
  assert.equal(ok.r.t, "auth"); assert.ok(ok.token);
  // resume with the token
  const r = await connect(srv.port, freshIp()); r.send({ t: "resume", token: ok.token });
  const auth = await r.next((m) => m.t === "auth" || m.t === "logout");
  assert.equal(auth.t, "auth"); assert.equal(auth.token, ok.token, "resume keeps the same token");
  assert.equal((await r.next("me")).me.name, name);
  // a forged or truncated token is refused
  const f = await connect(srv.port, freshIp());
  for (const token of [ok.token.slice(0, -2) + "00", "nonsense", ok.token.split(".")[0] + ".", "__proto__.x", ""]) {
    f.send({ t: "resume", token }); assert.equal((await f.next((m) => m.t === "logout" || m.t === "auth")).t, "logout", token);
  }
  [ok.c, r, f].forEach((x) => x.close());
});

test("logging in elsewhere replaces the old session; log-out-everywhere revokes tokens", async () => {
  const name = unique("Multi");
  const reg = await register(srv.port, name); const first = reg.token;
  const second = await login(srv.port, name, "secret123");
  assert.equal(await reg.c.closedWithin(), 4000, "the first connection is told it was replaced");
  const r = await connect(srv.port, freshIp()); r.send({ t: "resume", token: first });
  assert.equal((await r.next((m) => m.t === "logout" || m.t === "auth")).t, "logout", "old token no longer works");
  second.c.send({ t: "accountLogoutAll" }); assert.ok(await second.c.next("account_reauth"));
  const r2 = await connect(srv.port, freshIp()); r2.send({ t: "resume", token: second.token });
  assert.equal((await r2.next((m) => m.t === "logout" || m.t === "auth")).t, "logout");
  [r, r2, second.c].forEach((x) => x.close());
});

test("shared network: normal logins from one address are never throttled; guessing is", async () => {
  const shared = freshIp(), names = [];
  for (let i = 0; i < 2; i++) { const n = unique("Shr"); names.push(n); (await register(srv.port, n, "secret123", freshIp())).c.close(); }
  for (let i = 0; i < 35; i++) { // more than the old limit of 30 per 10 minutes
    const who = names[i % 2];
    const r = await login(srv.port, who, "secret123", shared);
    assert.equal(r.r.t, "auth", "login " + i + " should succeed: " + JSON.stringify(r.r)); r.c.close();
  }
  for (let i = 0; i < 10; i++) { const w = await login(srv.port, names[0], "nope" + i, shared); assert.match(w.r.text, /Wrong name/); w.c.close(); }
  const locked = await login(srv.port, names[0], "secret123", shared);
  assert.match(locked.r.text, /Too many failed attempts/, "that account is locked from that address, even with the right password"); locked.c.close();
  const neighbour = await login(srv.port, names[1], "secret123", shared);
  assert.equal(neighbour.r.t, "auth", "the other player on the same network still gets in"); neighbour.c.close();
  const away = await login(srv.port, names[0], "secret123", freshIp());
  assert.equal(away.r.t, "auth", "the owner can still log in from home"); away.c.close();
});

/* ---------------- privacy ---------------- */
test("profiles: privacy flags are honoured and the network fingerprint is never sent", async () => {
  const a = await register(srv.port, unique("Priv")), b = await register(srv.port, unique("Peek"));
  const aId = a.me.me.id;
  a.c.send({ t: "accountPrefs", privateProfile: true, hideStats: true, hideCountry: true }); await sleep(150);
  a.c.send({ t: "setProfile", country: a.me.countries[0], bio: "hello" }); await sleep(150);
  b.c.send({ t: "profile", id: aId });
  assert.match((await b.c.next("toast")).text, /private/);
  a.c.send({ t: "friendAdd", id: b.me.me.id }); await sleep(150);
  b.c.send({ t: "profile", id: aId });
  const prof = (await b.c.next("profile")).p;
  assert.equal(prof.country, "", "hidden country"); assert.equal(prof.won, 0); assert.equal(prof.played, 0);
  a.c.send({ t: "online" }); b.c.send({ t: "online" }); b.c.send({ t: "board", type: "wins" }); await sleep(300);
  const seen = await everythingSeen([a.c, b.c]);
  assert.ok(!seen.includes("ipFingerprint"), "no payload contains ipFingerprint");
  assert.ok(!/"tokenHash"|"salt"|"hash"/.test(seen), "no credential fields are sent");
  a.c.close(); b.c.close();
});

/* ---------------- daily board and replays ---------------- */
async function playUntilOver(c, label = "") {
  let game = null;
  for (let i = 0; i < 256 && !(game && (game.status === "lost" || game.status === "won")); i += 10) {
    for (let k = i; k < i + 10; k++) c.send({ t: "reveal", i: k });
    await sleep(120);
    const msgs = c.inbox.filter((m) => m.t === "game"); game = msgs[msgs.length - 1] || game;
  }
  return game;
}
test("daily board: a replay of today's board is hidden until you have finished your own try", async () => {
  const alice = await register(srv.port, unique("Dly")), bob = await register(srv.port, unique("Spy"));
  alice.c.send({ t: "daily" });
  const start = await alice.c.next((m) => m.t === "game" && m.kind === "daily");
  const gameId = start.gameId; assert.ok(gameId);
  const over = await playUntilOver(alice.c); assert.ok(["lost", "won"].includes(over.status), "alice finished");
  await sleep(300);
  bob.c.send({ t: "game_get", id: String(gameId) });
  assert.match((await bob.c.next((m) => m.t === "toast" || m.t === "replay")).text || "REPLAY SENT", /hidden until you have finished/);
  bob.c.send({ t: "daily" }); await bob.c.next((m) => m.t === "game" && m.kind === "daily");
  bob.c.send({ t: "game_get", id: String(gameId) });
  assert.match((await bob.c.next((m) => m.t === "toast" || m.t === "replay")).text || "REPLAY SENT", /hidden until you have finished/, "still locked while bob is mid-game");
  await playUntilOver(bob.c); await sleep(200); bob.c.skip();
  bob.c.send({ t: "game_get", id: String(gameId) });
  const rep = await bob.c.next((m) => m.t === "replay" || m.t === "toast");
  assert.equal(rep.t, "replay", "unlocked once bob has finished");
  assert.equal(rep.replay.mode, "Daily");
  alice.c.send({ t: "game_get", id: String(gameId) });
  assert.equal((await alice.c.next((m) => m.t === "replay" || m.t === "toast")).t, "replay", "the owner can always watch");
  alice.c.close(); bob.c.close();
});

test("replay access: replay_get only returns your own replays", async () => {
  const a = await register(srv.port, unique("Own")), b = await register(srv.port, unique("Oth"));
  a.c.send({ t: "solo", mode: "beginner" }); await a.c.next((m) => m.t === "game");
  for (let i = 0; i < 81; i += 9) { for (let k = i; k < i + 9; k++) a.c.send({ t: "reveal", i: k }); await sleep(80); }
  await sleep(300);
  a.c.send({ t: "accountPrefs" }); const me = (await a.c.next((m) => m.t === "me" && m.me.replays.length)).me;
  a.c.skip(); a.c.send({ t: "replay_get", id: me.replays[0].id }); const own = await a.c.next((m) => m.t === "replay" || (m.t === "toast" && /not found/.test(m.text))); assert.equal(own.t, "replay", JSON.stringify(own).slice(0, 200) + " id=" + me.replays[0].id);
  b.c.send({ t: "replay_get", id: me.replays[0].id }); assert.match((await b.c.next((m) => m.t === "replay" || m.t === "toast")).text, /not found/);
  a.c.close(); b.c.close();
});

/* ---------------- admin ---------------- */
test("admin permissions", async () => {
  const root = await register(srv.port, "root"), mod = await register(srv.port, unique("Mod")), pleb = await register(srv.port, unique("Pleb"));
  assert.equal(root.me.me.isAdmin, true, "configured admin");
  // a normal player cannot use any admin action
  for (const t of ["admin_state", "admin_give", "admin_mod", "admin_announce", "admin_gift_drop", "admin_toggle_duels", "admin_clear_chat"]) pleb.c.send({ t, targetId: root.me.me.id, action: "ban", gold: 999, text: "hi", gems: 5 });
  await sleep(300);
  assert.ok(!pleb.c.inbox.some((m) => m.t === "admin_state" || m.t === "announce"), "no admin data or effects for a player");
  assert.equal(root.c.closeCode, null, "root was not touched");
  // wrong secret x5 locks claiming, even for the right secret afterwards
  for (let i = 0; i < 5; i++) { mod.c.send({ t: "admin_claim", secret: "guess" + i }); assert.match((await mod.c.next("toast")).text, /Invalid admin secret/); }
  mod.c.send({ t: "admin_claim", secret: ENV.ADMIN_SECRET }); assert.match((await mod.c.next("toast")).text, /Too many attempts/);
  // another player with the right secret becomes an admin, but cannot touch the configured admin
  const mod2 = await register(srv.port, unique("Mod2"));
  mod2.c.send({ t: "admin_claim", secret: ENV.ADMIN_SECRET });
  assert.match((await mod2.c.next((m) => m.t === "toast" && /Admin privileges/.test(m.text))).text, /activated/);
  mod2.c.send({ t: "admin_mod", targetId: root.me.me.id, action: "ban", reason: "coup" });
  assert.match((await mod2.c.next((m) => m.t === "toast" && /cannot/.test(m.text))).text, /same or higher rank/);
  mod2.c.send({ t: "admin_mod", targetId: mod2.me.me.id, action: "tempban", hours: 1 });
  assert.match((await mod2.c.next((m) => m.t === "toast" && /yourself/.test(m.text))).text, /yourself/);
  // and the configured admin can moderate normally
  root.c.send({ t: "admin_mod", targetId: mod2.me.me.id, action: "kick" });
  assert.equal(await mod2.c.closedWithin(), 4002);
  [root, mod, pleb, mod2].forEach((x) => x.c.close());
});

/* ---------------- WebSocket validation ---------------- */
test("websocket: bad input is ignored or the socket is closed, and the server keeps running", async () => {
  const u = await register(srv.port, unique("Ws"));
  // junk that must simply be ignored
  for (const m of [{ t: "nope" }, { t: "__proto__" }, { t: "constructor" }, { t: "toString" }, { t: "x".repeat(100) }, { t: "queue", mode: "__proto__" }, { t: "challenge", id: "x", mode: "constructor" },
                   { t: "equip", kind: "__proto__", id: "x" }, { t: "friendAdd", id: "__proto__" }, { t: "reveal", i: "5" }, { t: "reveal", i: -1 }, { t: "reveal", i: 1e9 }, { t: "board", type: "constructor" },
                   { t: "solo", mode: "constructor" }, { t: "profile", id: { a: 1 } }]) u.c.send(m);
  await sleep(300);
  assert.equal(u.c.closeCode, null, "still connected after junk");
  u.c.send({ t: "ping" }); assert.ok(await u.c.next("pong"), "still answering");
  // 5 unparseable messages close the socket
  const bad = await connect(srv.port, freshIp());
  for (let i = 0; i < 5; i++) bad.sendRaw("{not json"); assert.equal(await bad.closedWithin(), 1008);
  // binary frames are not accepted
  const bin = await connect(srv.port, freshIp());
  for (let i = 0; i < 5; i++) bin.sendRaw(Buffer.from([1, 2, 3]), { binary: true }); assert.equal(await bin.closedWithin(), 1008);
  // non-object payloads count as invalid
  const arr = await connect(srv.port, freshIp());
  for (const x of ["[]", "5", "null", '"str"', '{"t":5}']) arr.sendRaw(x); assert.equal(await arr.closedWithin(), 1008);
  // oversized frame
  const big = await connect(srv.port, freshIp()); big.sendRaw(JSON.stringify({ t: "chat", text: "a".repeat(300 * 1024) })); assert.equal(await big.closedWithin(), 1009);
  // flooding
  const flood = await connect(srv.port, freshIp());
  for (let i = 0; i < 600; i++) flood.send({ t: "ping" }); assert.equal(await flood.closedWithin(), 1008);
  // unauthenticated sockets get nothing
  const anon = await connect(srv.port, freshIp()); anon.send({ t: "ping" }); anon.send({ t: "online" }); anon.send({ t: "board", type: "wins" });
  await sleep(300); assert.equal(anon.inbox.length, 0);
  [u.c, anon].forEach((x) => x.close());
  const health = await fetch("http://127.0.0.1:" + srv.port + "/health"); assert.equal(await health.text(), "ok");
});

test("http: a malformed URL no longer crashes the server", async () => {
  for (const target of ["//", "//a b", "http://["]) {
    await new Promise((resolve) => { const s = net.connect(srv.port, "127.0.0.1", () => s.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); s.on("data", () => {}); s.on("close", resolve); s.on("error", resolve); });
  }
  assert.equal(srv.child.exitCode, null, "server process is still alive");
  assert.equal(await (await fetch("http://127.0.0.1:" + srv.port + "/health")).text(), "ok");
  const page = await fetch("http://127.0.0.1:" + srv.port + "/play"); assert.equal(page.status, 200);
  assert.equal((await fetch("http://127.0.0.1:" + srv.port + "/nothing-here")).status, 404);
});

/* ---------------- persistence and shutdown ---------------- */
test("shutdown saves everything, and accounts and sessions survive a restart", async () => {
  const dir = tmpDir("persist"), dataFile = path.join(dir, "data.json");
  const s1 = await startServer({ env: ENV, dataFile });
  const name = unique("Keep"), reg = await register(s1.port, name, "secret123");
  reg.c.send({ t: "setProfile", bio: "still here" }); await sleep(100);
  assert.equal(fs.existsSync(dataFile), false, "nothing written yet (the first save is debounced)");
  const code = await s1.stop("SIGTERM");
  assert.equal(code, 0, "clean exit");
  const saved = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  assert.ok(Object.values(saved.users).some((u) => u.name === name && u.bio === "still here"), "the account was written on shutdown");
  const s2 = await startServer({ env: ENV, dataFile });
  const r = await connect(s2.port, freshIp()); r.send({ t: "resume", token: reg.token });
  assert.equal((await r.next((m) => m.t === "auth" || m.t === "logout")).t, "auth", "the saved session still works after a restart");
  assert.equal((await r.next("me")).me.bio, "still here");
  const l = await login(s2.port, name, "secret123"); assert.equal(l.r.t, "auth");
  [r, l.c].forEach((x) => x.close()); await s2.stop();
});

test("existing data files load: an old account without the newer fields still works", async () => {
  const dir = tmpDir("legacy"), dataFile = path.join(dir, "data.json");
  // Build a realistic old record: a normal account with every field added in later versions removed.
  const { loadServer } = require("./helpers"), S = loadServer(), old = S.newUser("OldTimer", "oldpass1");
  for (const k of ["publicId", "streak", "bestStreak", "bestBvs", "cellsTotal", "loginDay", "loginStreak", "dailyDone", "dailyDay", "dailyTime", "avatar", "country", "bio", "friends", "boardStyle", "numFont", "numColor", "textFont",
    "grantedFonts", "isAdmin", "mutedUntil", "bannedUntil", "banReason", "privateProfile", "hideOnline", "hideStats", "hideCountry", "allowDMs", "allowFriendRequests", "blockedUsers", "dungeonStats", "dungeonDifficulty", "ipFingerprint"]) delete old[k];
  old.gold = 321; old.elo = 1200; old.tokenHash = "";
  const legacy = { users: { [old.id]: old }, clubs: {}, modLog: [], games: {}, nextGameId: 5, nextPublicUserId: 1 };
  fs.writeFileSync(dataFile, JSON.stringify(legacy));
  const s = await startServer({ env: ENV, dataFile });
  const l = await login(s.port, "OldTimer", "oldpass1"); assert.equal(l.r.t, "auth");
  const me = (await l.c.next("me")).me;
  assert.equal(me.gold, 321); assert.equal(me.elo, 1200); assert.equal(me.name, "OldTimer");
  l.c.close(); assert.equal(await s.stop(), 0);
  const after = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  assert.equal(Object.values(after.users)[0].gold, 321, "data preserved through a load and save cycle");
});

test("retired themes: an account that saved a removed theme loads on its replacement", async () => {
  const { loadServer } = require("./helpers"), S = loadServer();
  const map = { teal95: "classic", paper: "graph", slate: "silver", olive: "sage" };
  const users = {};
  for (const [old, now] of Object.entries(map)) { const u = S.newUser("T" + old, "oldpass1"); u.theme = old; u.gold = 77; users[u.id] = u; map[old] = [now, u.name]; }
  const dir = tmpDir("themes"), dataFile = path.join(dir, "data.json");
  fs.writeFileSync(dataFile, JSON.stringify({ users, clubs: {}, modLog: [], games: {}, nextGameId: 1, nextPublicUserId: 1 }));
  const s = await startServer({ env: ENV, dataFile });
  for (const [old, [now, name]] of Object.entries(map)) {
    const l = await login(s.port, name, "oldpass1"); assert.equal(l.r.t, "auth", old);
    const me = (await l.c.next("me")).me;
    assert.equal(me.theme, now, `${old} -> ${now}`); assert.equal(me.gold, 77); l.c.close();
  }
  assert.equal(await s.stop(), 0);
});

/* ---------------- replay cursor path ---------------- */
test("replays store the cursor path and exact click positions, and ignore junk samples", async () => {
  const a = await register(srv.port, unique("Cur"));
  a.c.send({ t: "solo", mode: "beginner" }); await a.c.next((m) => m.t === "game");
  a.c.send({ t: "cur", s: [[300, 0.5, 0.5], [200, 1.25, 0.75], ["x", 1, 1], [10, 999, 999], [-5, 1, 1], [100, 2.5, 2.5]] });
  await sleep(50);
  a.c.send({ t: "reveal", i: 40, x: 4.37, y: 4.62 });
  await sleep(40);
  a.c.send({ t: "cur", s: [[10, 4.4, 4.6]] });
  for (let k = 0; k < 81; k++) a.c.send({ t: "reveal", i: k });
  await sleep(500);
  a.c.send({ t: "accountPrefs" }); const me = (await a.c.next((m) => m.t === "me" && m.me.replays.length)).me;
  a.c.skip(); a.c.send({ t: "replay_get", id: me.replays[0].id });
  const { replay } = await a.c.next("replay");
  assert.ok(Array.isArray(replay.cursor) && replay.cursor.length % 3 === 0 && replay.cursor.length >= 6, "cursor path stored: " + JSON.stringify(replay.cursor));
  assert.ok(replay.cursor.every(Number.isFinite), "only numbers");
  for (let q = 0; q < replay.cursor.length; q += 3) assert.ok(replay.cursor[q] >= 0 && replay.cursor[q + 1] < 1000, "no junk position");
  const first = replay.frames[0];
  assert.deepEqual([first[6], first[7]], [437, 462], "click position kept to a hundredth of a cell");
  a.c.close();
});
