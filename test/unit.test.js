"use strict";
const ZiNi = require("../client/zini");
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const { loadServer, addPlayer, tmpDir } = require("./helpers");

const room = (S, name, floor = 3) => ({ gameId: 1, floor, difficulty: "normal", hearts: 3, relics: [], choices: [], doors: [], loot: 0, assisted: false, room: name, clubPointsCounted: {}, cellsOpened: 0, officialSnapshot: null });
function clearFloor(S, u, run, goal) {
  S.runs.set(u.id, run); run.game = S.floorGame(run); S.ensureBoard(run.game, 0);
  if (goal) run.goal = goal;
  run.game.status = "won"; run.game.started = Date.now() - 1000;
  S.floorCleared(u, run);
}

test("dungeon: every room can be cleared, including with every kind of bonus goal (bonusGems regression)", () => {
  const S = loadServer(), { u, out } = addPlayer(S);
  const goals = [{ type: "safe", text: "" }, { type: "time", secs: 9999, text: "" }, { type: "noradar", text: "" }];
  let cleared = 0;
  for (const name of Object.keys(S.ROOMS)) for (const goal of goals) for (let i = 0; i < 30; i++) {
    clearFloor(S, u, room(S, name, 1 + (i % 9)), S.ROOMS[name].boss && name !== "clock" ? null : goal); cleared++;
  }
  assert.equal(cleared, Object.keys(S.ROOMS).length * 90);
  const popups = out.filter((m) => m.t === "win_popup");
  assert.ok(popups.some((p) => /^Goal met/.test(p.note)), "a met goal is reported");
  assert.ok(popups.every((p) => !/undefined|NaN/.test(p.note)), "notes never print undefined or NaN");
});

test("dungeon: rewards shown in the win popup are exactly what the account received", () => {
  const S = loadServer(), { u, out } = addPlayer(S);
  for (const goal of [null, { type: "safe", text: "" }]) {
    out.length = 0;
    const before = { gold: u.gold, iron: u.iron, gems: u.gems, xp: u.xp + u.level * 1000 };
    clearFloor(S, u, room(S, "cavern", 4), goal);
    const pop = out.find((m) => m.t === "win_popup");
    assert.ok(pop, "popup sent");
    assert.equal(u.gold - before.gold, pop.gains.gold);
    assert.equal(u.iron - before.iron, pop.gains.iron);
    assert.equal(u.gems - before.gems, pop.gains.gems);
    assert.ok(pop.gains.gold > 0);
  }
  assert.equal(S.runs.get(u.id).floor, 4, "the floor only advances once a relic is chosen");
  assert.ok(S.runs.get(u.id).choices.length > 0, "relic choices are offered after a clear");
});

test("dungeon: assisted floors pay half", () => {
  const S = loadServer(), { u, out } = addPlayer(S);
  clearFloor(S, u, room(S, "cavern", 4), null);
  const normal = out.filter((m) => m.t === "win_popup").pop().gains.gold;
  const run = room(S, "cavern", 4); S.runs.set(u.id, run); run.game = S.floorGame(run); S.ensureBoard(run.game, 0); run.game.assisted = true; run.game.status = "won"; run.game.started = Date.now() - 1000;
  S.floorCleared(u, run);
  const assisted = out.filter((m) => m.t === "win_popup").pop().gains.gold;
  assert.ok(assisted <= Math.ceil(normal / 2) + 1, `assisted ${assisted} vs normal ${normal}`);
});

test("solo win: popup gains match the balance change", () => {
  const S = loadServer(), { u, out } = addPlayer(S);
  const g = S.makeGame("solo", "beginner", 9, 9, 10); g.gameId = 5; // a rare board under 4 3BV pays nothing by design, so draw again if we get one
  do { g.board = null; S.ensureBoard(g, 0); } while (ZiNi.solve(9, 9, [...g.board.mine.keys()].filter((i) => g.board.mine[i])).bv < 4);
  g.cellsOpened = 60; g.started = Date.now() - 30000;
  const gold = u.gold; S.finishSolo(u, g, true);
  const pop = out.find((m) => m.t === "win_popup");
  assert.ok(pop && pop.gains.gold > 0);
  assert.equal(u.gold - gold, pop.gains.gold);
});

test("daily board: same all day, right size, safe start, correct numbers, secret-dependent", () => {
  const A = loadServer({ UPSTASH_REDIS_REST_TOKEN: "secret-one" }), A2 = loadServer({ UPSTASH_REDIS_REST_TOKEN: "secret-one" }), B = loadServer({ UPSTASH_REDIS_REST_TOKEN: "secret-two" });
  const d = A.dailyBoard();
  assert.equal(d, A.dailyBoard(), "cached within a day");
  assert.equal(d.id, A.dayId());
  assert.deepEqual([d.w, d.h, d.m], [16, 16, 40]);
  assert.equal(d.board.mine.reduce((a, b) => a + b, 0), 40);
  assert.equal(d.board.mine[d.start], 0, "the first square is never a mine");
  assert.deepEqual([...A2.dailyBoard().board.mine], [...d.board.mine], "deterministic for one secret");
  assert.notDeepEqual([...B.dailyBoard().board.mine], [...d.board.mine], "a different secret gives a different board");
  for (let i = 0; i < 256; i++) if (!d.board.mine[i]) {
    let n = 0; const x = i % 16, y = Math.floor(i / 16);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const X = x + dx, Y = y + dy; if (X >= 0 && X < 16 && Y >= 0 && Y < 16) n += d.board.mine[Y * 16 + X]; }
    assert.equal(d.board.num[i], n, "number at " + i);
  }
});

test("daily replay access: locked until the viewer has finished their own try", () => {
  const S = loadServer(), a = addPlayer(S, "alice"), b = addPlayer(S, "bob");
  const today = { mode: "Daily", ownerId: a.u.id, created: Date.now(), gameId: 9, nums: [], frames: [] };
  assert.equal(S.dailyReplayLocked(a.u, today), false, "owner can always watch");
  assert.equal(S.dailyReplayLocked(b.u, today), true, "has not played today");
  b.u.dailyDone = S.dayId();
  S.games.set(b.u.id, { kind: "daily", status: "playing" });
  assert.equal(S.dailyReplayLocked(b.u, today), true, "still mid-game");
  S.games.set(b.u.id, { kind: "daily", status: "lost" });
  assert.equal(S.dailyReplayLocked(b.u, today), false, "finished their own try");
  const old = { ...today, created: Date.now() - 3 * 86400000 };
  b.u.dailyDone = ""; S.games.delete(b.u.id);
  assert.equal(S.dailyReplayLocked(b.u, old), false, "old daily boards are history");
  assert.equal(S.dailyReplayLocked(b.u, { ...today, mode: "beginner" }), false, "other modes are not affected");
});

test("daily leaderboard only links to a replay from today's board", () => {
  const S = loadServer(), a = addPlayer(S, "alice");
  a.u.dailyDay = S.dayId(); a.u.dailyTime = 50;
  a.u.replays = [
    { mode: "Daily", result: "Won", assisted: false, time: 20, gameId: 1, created: Date.now() - 5 * 86400000 },
    { mode: "Daily", result: "Won", assisted: false, time: 55, gameId: 2, created: Date.now() },
  ];
  assert.equal(S.leaderboard("daily")[0].gameId, 2);
});

test("profile payloads never contain the network fingerprint", () => {
  const S = loadServer(), { u } = addPlayer(S);
  u.ipFingerprint = "deadbeef".repeat(8);
  const text = JSON.stringify(S.profile(u));
  assert.ok(!text.includes("ipFingerprint") && !text.includes("deadbeef"));
  assert.ok(!/"hash"|"salt"|"tokenHash"/.test(text));
});

test("user lookups ignore prototype keys", () => {
  const S = loadServer(), { u } = addPlayer(S, "root");
  for (const bad of ["__proto__", "constructor", "toString", "hasOwnProperty", {}, [], null, 7]) assert.equal(S.userById(bad), null);
  assert.equal(S.userById(u.id), u);
  u.isAdmin = true; // an admin acting on a bogus id must not touch Object.prototype
  for (const key of ["admin_mod", "admin_give"]) S.handlers[key](u, { targetId: "__proto__", action: "toggle_admin", gold: 5, minutes: 5 });
  S.handlers.friendAdd(u, { id: "__proto__" }); S.handlers.dm(u, { toId: "__proto__", text: "hi" }); S.handlers.dmHistory(u, { withId: "constructor" });
  assert.equal({}.isAdmin, undefined); assert.equal({}.mutedUntil, undefined); assert.equal({}.gold, undefined);
  assert.ok(!u.friends.includes(undefined));
});

test("admin moderation respects rank and cannot lock yourself out", () => {
  const S = loadServer({ ADMIN_USERS: "root", ADMIN_SECRET: "x" });
  const root = addPlayer(S, "root"), mod = addPlayer(S, "mod"), pleb = addPlayer(S, "pleb");
  mod.u.isAdmin = true; assert.equal(root.u.isAdmin, true);
  S.handlers.admin_mod(mod.u, { targetId: root.u.id, action: "ban", reason: "x" });
  assert.equal(root.u.bannedUntil || 0, 0, "a claimed admin cannot ban a configured admin");
  S.handlers.admin_mod(mod.u, { targetId: mod.u.id, action: "ban" });
  assert.equal(mod.u.bannedUntil || 0, 0, "nobody can ban themselves");
  S.handlers.admin_mod(mod.u, { targetId: pleb.u.id, action: "mute", minutes: 5 });
  assert.ok(pleb.u.mutedUntil > Date.now(), "admins can moderate players");
  S.handlers.admin_mod(root.u, { targetId: mod.u.id, action: "mute", minutes: 5 });
  assert.ok(mod.u.mutedUntil > Date.now(), "configured admins outrank claimed admins");
  assert.ok(S.db.modLog.length >= 2, "actions are logged");
});

test("persistence: a failed write is retried, nothing is dropped", async () => {
  const dir = tmpDir("flush"), file = path.join(dir, "missing", "data.json");
  const S = loadServer({ DATA_FILE: file, UPSTASH_REDIS_REST_URL: undefined });
  const { u } = addPlayer(S, "keeper"); S.touch(u);
  const quiet = console.error; console.error = () => {};
  try { await S.flush(); } finally { console.error = quiet; }
  assert.ok(S.dirty.users.has(u.id), "user is still queued after the failure");
  assert.ok(S.pendingWrites() > 0);
  fs.mkdirSync(path.dirname(file));
  await S.flush();
  assert.equal(S.pendingWrites(), 0);
  assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).users[u.id], "user reached the file");
});

test("persistence: a public replay that fails to reach Redis is queued for retry", async () => {
  const S = loadServer({ UPSTASH_REDIS_REST_URL: "https://127.0.0.1:1", UPSTASH_REDIS_REST_TOKEN: "tok-secret", DATA_FILE: path.join(tmpDir("redis"), "d.json") });
  const { u } = addPlayer(S, "replayer");
  const quiet = console.error; const lines = []; console.error = (...a) => lines.push(a.join(" "));
  try { await S.publishReplay(u, { gameId: 77, created: Date.now(), mode: "beginner" }); await S.flush(); } finally { console.error = quiet; }
  assert.ok(S.pendingReplays.has("77"), "replay waits for the next successful flush");
  assert.ok(S.pendingWrites() > 0);
  assert.ok(!lines.join("\n").includes("tok-secret"), "secrets never reach the log");
});

test("login throttle counts failures per address and per account, not every message", () => {
  const S = loadServer();
  for (let i = 0; i < 9; i++) S.authFailed("1.1.1.1", "Alice");
  assert.equal(S.authBlocked("1.1.1.1", "alice"), false);
  S.authFailed("1.1.1.1", "alice");
  assert.equal(S.authBlocked("1.1.1.1", "ALICE"), true, "10 wrong passwords lock that account from that address");
  assert.equal(S.authBlocked("1.1.1.1", "bob"), false, "a neighbour on the same network is unaffected");
  assert.equal(S.authBlocked("2.2.2.2", "alice"), false, "the real owner on another network is unaffected");
});

test("admins can delete accounts, within their rank and only with the right name", () => {
  const S = loadServer({ ADMIN_USERS: "X_x" }), boss = addPlayer(S, "X_x"), mod = addPlayer(S, "mod"), p = addPlayer(S, "player"), pal = addPlayer(S, "pal");
  assert.equal(boss.u.isAdmin, true); mod.u.isAdmin = true; pal.u.friends = [p.u.id];
  S.db.clubs.c1 = { id: "c1", name: "Club", tag: "C", owner: p.u.id, members: [p.u.id, pal.u.id], points: 0 };
  const t = S.Room.make(p.u, { type: "brush", rarity: 1, finish: "plain", wear: 0.2 }, "test");
  const del = (by, who, confirm = who.u.name) => S.handlers.admin_delete_account(by.u, { targetId: who.u.id, confirm });
  del(pal, p); del(boss, p, "wrong"); del(mod, boss); del(boss, boss); assert.equal(Object.keys(S.db.users).length, 4);
  S.dirty.clubs.clear(); S.dirty.users.clear(); del(boss, p);
  assert.equal(S.db.users[p.u.id], undefined); assert.equal(S.db.tools[t.id], undefined);
  assert.deepEqual([...pal.u.friends], []); assert.equal(S.db.clubs.c1.owner, pal.u.id);
  del(boss, mod); assert.equal(S.db.users[mod.u.id], undefined);
  assert.equal(S.db.modLog[0].action, "DELETE_ACCOUNT");
  S.handlers.accountDelete(boss.u, { pass: "secret123" }); assert.ok(S.db.users[boss.u.id], "the configured admin name must not become free");
});

test("clearing banned accounts only removes banned ones and lets their network register", () => {
  const S = loadServer({ ADMIN_USERS: "X_x" }), boss = addPlayer(S, "X_x"), bad = addPlayer(S, "bad"), temp = addPlayer(S, "temp"), ok = addPlayer(S, "ok"), past = addPlayer(S, "past"), mod = addPlayer(S, "mod");
  mod.u.isAdmin = true; bad.u.bannedUntil = Date.now() + 1e9; temp.u.bannedUntil = Date.now() + 1e6; past.u.bannedUntil = Date.now() - 1;
  bad.u.ipFingerprint = "netA"; ok.u.ipFingerprint = "netB"; S.db.regs.netA = [Date.now(), Date.now()]; S.db.regs.netB = [Date.now()];
  const ids = [bad, temp, ok, past, boss].map((p) => p.u.id);
  S.handlers.admin_clear_banned(ok.u, { ids }); S.handlers.admin_clear_banned(boss.u, {}); assert.equal(Object.keys(S.db.users).length, 6);
  boss.u.bannedUntil = Date.now() + 1e9; S.handlers.admin_clear_banned(mod.u, { ids: [boss.u.id] }); assert.ok(S.db.users[boss.u.id]); boss.u.bannedUntil = 0;
  S.handlers.admin_clear_banned(boss.u, { ids });
  assert.deepEqual(Object.values(S.db.users).map((u) => u.name).sort(), ["X_x", "mod", "ok", "past"]);
  assert.equal(S.db.regs.netA.length, 0); assert.equal(S.db.regs.netB.length, 1);
});
