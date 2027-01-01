"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const { loadServer, addPlayer, startServer, register, sleep, tmpDir } = require("./helpers");

test("moderators can do exactly what they were given", () => {
  const S = loadServer({ ADMIN_USERS: "X_x" }), boss = addPlayer(S, "X_x").u, m = addPlayer(S, "mod").u, m2 = addPlayer(S, "mod2").u, p = addPlayer(S, "player").u, H = S.handlers, act = (by, who, action, x = {}) => H.admin_mod(by, { targetId: who.id, action, ...x });
  H.admin_set_mod(p, { targetId: p.id, mod: { ban: true } }); assert.equal(p.mod, null, "nobody promotes themselves");
  act(p, m, "mute", { minutes: 5 }); assert.equal(m.mutedUntil, 0);
  H.admin_set_mod(boss, { targetId: m.id, mod: { mute: true, tempban: true, ban: "yes", isAdmin: true, maxMute: 30, maxBan: 5 } }); H.admin_set_mod(boss, { targetId: m2.id, mod: {} });
  assert.deepEqual(JSON.parse(JSON.stringify(m.mod)), { mute: true, tempban: true, maxMute: 30, maxBan: 5 }); assert.equal(m2.mod.maxMute, 60);
  act(m, p, "mute", { minutes: 31 }); assert.equal(p.mutedUntil, 0); act(m, p, "mute", { minutes: 30 }); assert.ok(p.mutedUntil > Date.now());
  act(m, p, "tempban", { hours: 6 }); act(m, p, "ban"); assert.equal(p.bannedUntil, 0);
  for (const a of ["toggle_admin", "grant_all_trophies", "adjust_elo", "reset_elo", "reset_streak", "force_logout", "kick", "unban"]) act(m, p, a, { eloDelta: 50 });
  assert.equal(p.isAdmin, false); assert.equal(p.elo, 1000); assert.equal(p.trophies.length, 0);
  for (const t of [boss, m2, m]) { act(m, t, "mute", { minutes: 5 }); act(m, t, "tempban", { hours: 1 }); assert.equal(t.mutedUntil || 0, 0); assert.equal(t.bannedUntil || 0, 0); }
  act(boss, p, "ban"); const until = p.bannedUntil; act(m, p, "tempban", { hours: 1 }); assert.equal(p.bannedUntil, until, "a timed ban must not shorten a permanent one");
  const before = p.gold; H.admin_give(m, { targetId: p.id, gold: 50 }); H.admin_gift_drop(m, { gold: 5 }); H.admin_delete_account(m, { targetId: p.id, confirm: p.name }); H.admin_clear_banned(m, { ids: [p.id] }); H.admin_set_mod(m, { targetId: m.id, mod: { ban: true } });
  H.admin_save_update(m, { title: "a", text: "b" }); H.admin_words(m, { words: "abc" }); assert.equal(p.gold, before); assert.ok(S.db.users[p.id]); assert.ok(!m.mod.ban); assert.equal(S.db.updates.length, 0); assert.equal(S.db.blockedWords.length, 0);
  H.admin_set_mod(boss, { targetId: m.id, mod: { rules: true } }); H.admin_save_update(m, { title: "R", text: "x", type: "rules" }); H.admin_save_update(m, { title: "N", text: "x", type: "news" }); assert.deepEqual(S.db.updates.map((x) => x.type).join(), "rules");
  H.admin_save_update(boss, { title: "N", text: "x" }); const n = S.db.updates.find((x) => x.type === "news"); H.admin_save_update(m, { id: n.id, title: "hijack", text: "x", type: "rules" }); H.admin_delete_update(m, { id: n.id }); assert.equal(S.db.updates.find((x) => x.id === n.id).title, "N");
  H.admin_set_mod(boss, { targetId: m.id, mod: null }); assert.equal(m.mod, null); H.admin_save_update(m, { title: "Z", text: "x", type: "rules" }); assert.equal(S.db.updates.length, 2);
  H.admin_set_mod(boss, { targetId: m.id, mod: { mute: true } }); act(boss, m, "toggle_admin"); assert.equal(m.isAdmin, true); assert.equal(m.mod, null);
});
test("over a real connection: a moderator gets a trimmed panel and blocked actions stay blocked", async () => {
  const dataFile = path.join(tmpDir("mods"), "data.json");
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, updates: [{ id: 1, ts: 1, by: "X_x", title: "RULES!!!", text: "> 1. be nice", type: "news", pin: true }, { id: 2, ts: 2, by: "X_x", title: "Party", text: "x", type: "event" }, { id: 3, ts: 3, by: "X_x", title: "New rules for duels", text: "x", type: "news" }] }));
  const srv = await startServer({ env: { ADMIN_USERS: "X_x" }, dataFile });
  try {
    const boss = await register(srv.port, "X_x"), mod = await register(srv.port, "helper"), p = await register(srv.port, "player");
    boss.c.send({ t: "updates" }); const posts = (await boss.c.next("updates")).posts; assert.deepEqual(Object.fromEntries(posts.map((x) => [x.id, x.type])), { 1: "rules", 2: "news", 3: "news" });
    boss.c.send({ t: "admin_state" }); const users = (await boss.c.next("admin_state")).users, id = (n) => users.find((x) => x.name === n).id;
    mod.c.send({ t: "admin_state" }); await sleep(150); assert.ok(!mod.c.inbox.some((m) => m.t === "admin_state"));
    mod.c.skip(); boss.c.send({ t: "admin_set_mod", targetId: id("helper"), mod: { mute: true, delete_msg: true } });
    const st = await mod.c.next("admin_state"); assert.ok(st.users.length === 3 && !("gold" in st.users[0]) && !("mod" in st.users[0])); assert.equal(st.modLog.length, 0);
    await sleep(600); p.c.send({ t: "chat", text: "bad" }); const line = await mod.c.next((m) => m.t === "chat"); mod.c.send({ t: "admin_delete_msg", id: line.id }); assert.equal((await p.c.next("chat_delete")).id, line.id);
    mod.c.send({ t: "admin_give", targetId: id("helper"), gold: 99999 }); mod.c.send({ t: "admin_set_mod", targetId: id("helper"), mod: { ban: true } }); mod.c.send({ t: "admin_mod", targetId: id("player"), action: "mute", minutes: 10 });
    assert.match((await p.c.next((m) => m.t === "toast" && /muted/.test(m.text))).text, /10 minute/);
    await sleep(600); mod.c.send({ t: "chat", text: "hi" }); assert.equal((await p.c.next((m) => m.t === "chat" && m.text === "hi")).isMod, true);
    boss.c.send({ t: "admin_state" }); await sleep(200); const last = boss.c.inbox.filter((m) => m.t === "admin_state").pop(); assert.ok(last.users.find((x) => x.name === "helper").gold < 1000); assert.ok(!last.users.find((x) => x.name === "helper").mod.ban);
  } finally { await srv.stop(); }
});
