"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../lib/tools");
const { loadServer, addPlayer } = require("./helpers");
const last = (p, t) => p.out.filter((m) => m.t === t).pop();
const said = (p) => last(p, "toast")?.text || "";
function setup() {
  const S = loadServer(), a = addPlayer(S, "seller"), b = addPlayer(S, "buyer");
  for (const p of [a, b]) { p.u.level = 10; p.u.gold = 1000; p.u.iron = 500; p.u.gems = 500; }
  const give = (p, spec = {}) => { const t = S.Room.make(p.u, { type: "probe", rarity: 2, finish: "plain", wear: 0.3, ...spec }, "test"); t.freeAt = 0; return t; };
  return { S, a, b, give, H: S.handlers };
}

test("serials count up per model and are never reused", () => {
  const { S, a, give, H } = setup();
  const one = give(a), two = give(a), other = give(a, { type: "brush" });
  assert.deepEqual([one.serial, two.serial, other.serial], [1, 2, 1]);
  H.tool_scrap(a.u, { id: two.id }); assert.equal(S.db.tools[two.id], undefined);
  assert.equal(give(a).serial, 3);
});

test("market: gold moves once, less the fee, and the sale feeds the estimate", () => {
  const { S, a, b, give, H } = setup(), t = give(a);
  const est = T.estimate(t).price;
  H.market_sell(a.u, { id: t.id, price: est * 100 }); assert.equal(t.listing, null); assert.match(said(a), /price must be/);
  for (const bad of [-5, 1.5, "abc", null, Infinity]) { H.market_sell(a.u, { id: t.id, price: bad }); assert.equal(t.listing, null); }
  H.market_sell(a.u, { id: t.id, price: est }); assert.equal(t.listing.price, est);
  H.market_buy(a.u, { id: t.id, price: est }); assert.equal(t.owner, a.u.id);
  H.market_buy(b.u, { id: t.id, price: 1 }); assert.equal(t.owner, a.u.id);
  const total = a.u.gold + b.u.gold, fee = Math.floor(est * 0.05);
  H.market_buy(b.u, { id: t.id, price: est }); H.market_buy(b.u, { id: t.id, price: est });
  assert.equal(t.owner, b.u.id); assert.equal(b.u.gold, 1000 - est); assert.equal(a.u.gold, 1000 + est - fee); assert.equal(a.u.gold + b.u.gold, total - fee);
  assert.equal(S.Room.market().sales.length, 1); assert.equal(T.estimate(t, S.Room.market().sales).sales, 1);
  H.market_sell(b.u, { id: t.id, price: est }); assert.match(said(b), /cannot be traded yet/);
});

test("bound, equipped, someone else's and low-level tools cannot be sold", () => {
  const { a, b, give, H } = setup(), t = give(a);
  H.market_sell(b.u, { id: t.id, price: 90 }); assert.equal(t.listing, null);
  H.tool_equip(a.u, { id: t.id }); H.market_sell(a.u, { id: t.id, price: 90 }); assert.match(said(a), /Unequip/);
  H.tool_equip(a.u, { id: t.id }); t.bound = true; H.market_sell(a.u, { id: t.id, price: 90 }); assert.match(said(a), /bound/);
  t.bound = false; a.u.level = 1; H.market_sell(a.u, { id: t.id, price: 90 }); assert.match(said(a), /level 5/);
  H.tools(b.u); const starter = last(b, "tools").tools[0]; assert.equal(starter.bound, true); H.tools(b.u); assert.equal(last(b, "tools").tools.length, 1);
});

test("trades swap both sides together, and stale or one-sided offers fail", () => {
  const { S, a, b, give, H } = setup(), x = give(a), y = give(b, { type: "brush" });
  H.trade_offer(a.u, { to: b.u.id, give: [x.id], get: [], goldGive: 0, goldGet: 0 }); assert.match(said(a), /one-sided/);
  H.trade_offer(a.u, { to: b.u.id, give: [y.id], get: [x.id] }); assert.match(said(a), /changed hands/);
  H.trade_offer(a.u, { to: b.u.id, give: [x.id], get: [y.id], goldGive: 20 });
  const id = Object.keys(S.Room.market().offers)[0]; assert.ok(id);
  H.trade_answer(a.u, { id, yes: true }); assert.equal(x.owner, a.u.id, "the sender cannot accept their own offer");
  H.trade_answer(b.u, { id, yes: true });
  assert.deepEqual([x.owner, y.owner, a.u.gold, b.u.gold], [b.u.id, a.u.id, 980, 1020]);
  H.trade_answer(b.u, { id, yes: true }); assert.equal(b.u.gold, 1020);
  const p = give(a), q = give(b); H.trade_offer(a.u, { to: b.u.id, give: [p.id], get: [q.id] });
  const second = Object.keys(S.Room.market().offers)[0]; H.tool_scrap(a.u, { id: p.id });
  H.trade_answer(b.u, { id: second, yes: true }); assert.equal(q.owner, b.u.id);
});

test("fusing, sockets, repair, slots and account deletion", () => {
  const { S, a, give, H } = setup(), five = Array.from({ length: 5 }, () => give(a, { rarity: 1 }));
  H.tool_fuse(a.u, { ids: [five[0].id, five[0].id, five[1].id, five[2].id, five[3].id] }); assert.equal(Object.keys(S.db.tools).length, 5);
  H.tool_fuse(a.u, { ids: five.map((t) => t.id) });
  const left = Object.values(S.db.tools); assert.equal(left.length, 1); assert.equal(left[0].rarity, 2);
  const t = left[0];
  a.u.stones = { ruby: 1 }; H.tool_socket(a.u, { id: t.id, stone: "ruby" }); assert.deepEqual([...t.stones], ["ruby"]); assert.equal(a.u.stones.ruby, 0);
  H.tool_socket(a.u, { id: t.id, stone: "ruby" }); assert.equal(t.stones.length, 1);
  const best = t.best; t.wear = best + 0.0005 + 0.1; H.tool_repair(a.u, { id: t.id }); assert.equal(t.wear, best);
  for (const type of ["trowel", "brush", "shovel", "detector"]) H.tool_equip(a.u, { id: give(a, { type }).id });
  assert.equal(a.u.equip.length, 3);
  H.tool_forge(a.u, { kind: "forgeRare" }); assert.ok(last(a, "tool_new").tool.rarity >= 2);
  S.Room.release(a.u.id); assert.equal(Object.keys(S.db.tools).length, 0);
});

test("a win pays the tool bonus, wears the tool, and the popup agrees with the balance", () => {
  const { S, a, give } = setup(), t = give(a, { type: "brush", rarity: 4, wear: 0 });
  a.u.equip = [t.id]; const res = S.Room.onWin(a.u, "expert", { gold: 0, xp: 100 });
  assert.equal(res.extra.xp, 40); assert.equal(t.wins, 1); assert.ok(t.wear > 0);
  assert.ok(Math.abs(T.ODDS.reduce((x, y) => x + y) - 100) < 1e-9);
});

test("tools survive a restart on Redis, next to old values stored under the plain names", async () => {
  const store = { "ms:market": "old", "ms:tools": "old" };
  const run = ([cmd, key, ...rest]) => {
    if (cmd === "GET") return typeof store[key] === "string" ? store[key] : null;
    if (cmd === "SET") { store[key] = rest[0]; return "OK"; }
    if (typeof store[key] === "string") throw new Error("WRONGTYPE Operation against a key holding the wrong kind of value");
    if (cmd === "HGETALL") return Object.entries(store[key] || {}).flat();
    if (cmd === "HSET") { store[key] ||= {}; for (let i = 0; i < rest.length; i += 2) store[key][rest[i]] = rest[i + 1]; }
    if (cmd === "HDEL") for (const f of rest) delete store[key]?.[f];
    return 1;
  };
  const fake = async (url, opt) => {
    const body = JSON.parse(opt.body), safe = (c) => { try { return { result: run(c) }; } catch (e) { return { error: e.message }; } };
    const json = Array.isArray(body[0]) ? body.map(safe) : safe(body);
    return { ok: Array.isArray(body[0]) || !json.error, status: 200, json: async () => json };
  };
  const env = { UPSTASH_REDIS_REST_URL: "https://redis.test", UPSTASH_REDIS_REST_TOKEN: "x" };
  const A = loadServer(env, fake); await A.loadDB();
  const { u } = addPlayer(A, "keeper"); A.touch(u);
  const t = A.Room.make(u, { type: "brush", rarity: 1, finish: "plain", wear: 0.2 }, "test");
  const boss = addPlayer(A, "boss").u; boss.isAdmin = true;
  A.handlers.admin_save_update(boss, { title: "**Hi**", text: "a\nb" }); A.handlers.admin_words(boss, { words: "zonk" }); await A.flush();
  const B = loadServer(env, fake); await B.loadDB();
  assert.equal(B.db.tools[t.id].owner, u.id); assert.equal(B.Room.market().serials["brush:1"], 1);
  assert.equal(B.db.updates[0].text, "a\nb"); assert.deepEqual([...B.db.blockedWords], ["zonk"]);
  assert.deepEqual([store["ms:market"], store["ms:tools"]], ["old", "old"]);
});

test("each gemstone comes only from its own source", () => {
  const { S, a } = setup(), { Room } = S, u = a.u, n = (s) => u.stones?.[s] || 0, many = (f) => { u.stones = {}; for (let i = 0; i < 300; i++) f(); return Object.keys(u.stones).filter((s) => n(s)).sort(); };
  const win = (eff, time) => () => Room.onWin(u, "expert", { gold: 0, xp: 0 }, { eff, time, board: "expert" });
  assert.deepEqual(many(win(99, 151)), []);
  assert.deepEqual(many(win(100, 151)), ["amethyst"]);
  assert.deepEqual(many(win(99, 150)), ["emerald"]);
  assert.deepEqual(many(() => Room.onFloor(u, 2, false)), []);
  assert.deepEqual(many(() => Room.onFloor(u, 5, true)), ["topaz"]);
  assert.deepEqual(many(() => Room.onDuel(u)), ["ruby"]);
  u.stones = {}; u.level = 1; u.xp = 0; u.gear.amulet = 0;
  Room.onWin(u, "beginner", { gold: 0, xp: 0 }); assert.equal(n("sapphire"), 0);
  Room.onLevel(u); assert.equal(n("sapphire"), 1);
  const gems = u.gems; S.handlers.tool_forge(u, { kind: "cut", stone: "ruby" }); assert.equal(n("ruby"), 0); assert.equal(u.gems, gems);
});
