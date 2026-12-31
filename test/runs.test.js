"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
const Runs = require("../lib/runs");
const ECON = require("../lib/economy");

const S = loadServer();
let nextId = 1000;
function start(u, mode) {
  const M = S.MODES[mode], g = S.makeGame("solo", mode, M.w, M.h, M.m);
  g.gameId = ++nextId; S.games.set(u.id, g);
  S.handlers.reveal(u, { i: 0 });
  return g;
}
function finish(u, g) {
  for (let i = 0; i < g.w * g.h && g.status === "playing"; i++)
    if (!g.board.mine[i] && !g.open.has(i)) { g.started -= 100; S.handlers.reveal(u, { i }); }
}

test("final safe click wins on every difficulty, repeatedly", () => {
  for (const mode of ["beginner", "intermediate", "expert"])
    for (let n = 0; n < 40; n++) {
      const { u, out } = addPlayer(S, `win${mode}${n}`), g = start(u, mode);
      finish(u, g);
      assert.equal(g.status, "won");
      assert.equal(out.filter((m) => m.t === "game").pop().status, "won");
    }
});

test("flags block a reveal, count clicks, and can be removed", () => {
  const { u } = addPlayer(S, "flagger"), g = start(u, "expert");
  const i = g.board.mine.indexOf(1);
  S.handlers.flag(u, { i }); assert.ok(g.flags.has(i));
  S.handlers.reveal(u, { i }); assert.equal(g.status, "playing");
  S.handlers.flag(u, { i }); assert.ok(!g.flags.has(i));
  assert.equal(g.rightClicks, 2);
});

test("hitting a mine loses and is recorded in history", () => {
  const { u } = addPlayer(S, "loser"), g = start(u, "expert");
  S.handlers.reveal(u, { i: g.board.mine.indexOf(1) });
  assert.equal(g.status, "lost");
  assert.equal(u.history[0].result, "Lost");
  assert.equal(u.history[0].gameId, g.gameId);
});

test("cursor samples are stored on the server clock, in order and clamped", () => {
  const { u } = addPlayer(S, "mover"), g = start(u, "expert");
  g.started -= 5000;
  S.handlers.cursor(u, { gameId: g.gameId, now: 5000, points: [[4000, 1.5, 2.5], [3000, 999, -999], ["bad", 1, 1]] });
  S.handlers.cursor(u, { gameId: g.gameId + 1, now: 5000, points: [[4999, 1, 1]] });
  assert.equal(g.cursor.length, 2);
  assert.ok(g.cursor[1][0] >= g.cursor[0][0]);
  assert.deepEqual(g.cursor[1].slice(1), [31, -1]);
});

test("a finished run stores a full replay once and keeps the account copy small", async () => {
  const { u, out } = addPlayer(S, "keeper"), g = start(u, "beginner");
  g.started -= 2000;
  S.handlers.cursor(u, { gameId: g.gameId, now: 2000, points: [[100, 1, 1], [200, 2, 2]] });
  finish(u, g);
  assert.equal(u.replays.length, 1);
  assert.equal(u.replays[0].frames, undefined);
  await S.handlers.game_get(u, { id: String(g.gameId) });
  const replay = out.filter((m) => m.t === "replay").pop().replay;
  assert.ok(replay.frames.length > 0);
  assert.equal(replay.cursor.length, 2);
});

test("leaving a board half way records it as abandoned", () => {
  const { u } = addPlayer(S, "quitter"), g = start(u, "expert");
  S.handlers.solo(u, { mode: "beginner" });
  assert.equal(g.status, "abandoned");
  assert.equal(u.history[0].result, "Abandoned");
});

test("impossibly fast wins are not ranked and pay nothing", () => {
  const { u } = addPlayer(S, "bot"), g = start(u, "expert");
  const gold = u.gold;
  for (let i = 0; i < g.w * g.h; i++) if (!g.board.mine[i]) S.handlers.reveal(u, { i });
  assert.equal(g.status, "won");
  assert.equal(u.best.expert, undefined);
  assert.equal(u.history[0].verified, false);
  assert.equal(u.gold, gold);
});

test("harder boards pay more, and paid wins are capped per day", () => {
  assert.ok(ECON.modes.expert.gold > ECON.modes.intermediate.gold && ECON.modes.intermediate.gold > ECON.modes.beginner.gold);
  const { u } = addPlayer(S, "farmer");
  u.counters.daily = { id: S.dayId(), paid_expert: ECON.modes.expert.dailyPaidWins };
  const g = start(u, "expert"), gold = u.gold;
  finish(u, g);
  assert.equal(u.gold, gold);
});

test("quest rewards can only be claimed once, and purchases need the money", () => {
  const { u } = addPlayer(S, "claimer");
  u.counters.daily = { id: S.dayId(), wins: 3 };
  const gold = u.gold;
  S.handlers.claim(u, { id: "d_win" }); S.handlers.claim(u, { id: "d_win" });
  assert.equal(u.gold, gold + ECON.quests.d_win.gold);
  const [id, item] = Object.entries(S.SHOP).find(([, v]) => v.cost.gold && !v.season);
  u.gold = item.cost.gold - 1; S.handlers.buy(u, { id }); assert.ok(!u.owned.includes(id));
  u.gold = item.cost.gold; S.handlers.buy(u, { id }); S.handlers.buy(u, { id });
  assert.ok(u.owned.includes(id)); assert.equal(u.gold, 0);
});

test("record leaderboards use verified wins only and link to the run", () => {
  const rows = [
    { gameId: 1, mode: "expert", verified: true, time: 90, bvs: 2, eff: 60, created: Date.now() },
    { gameId: 2, mode: "expert", verified: false, time: 1, bvs: 99, eff: 100, created: Date.now() },
    { gameId: 3, mode: "expert", verified: true, time: 70, bvs: 1.5, eff: 80, created: Date.now() - 40 * 86400000 },
  ];
  assert.deepEqual(Runs.score(rows, "expert", "time", "all"), { value: 70, gameId: 3 });
  assert.deepEqual(Runs.score(rows, "expert", "time", "week"), { value: 90, gameId: 1 });
  assert.equal(Runs.score(rows, "expert", "avg5", "all"), null);
  const { u } = addPlayer(S, "ranked"); u.history = rows;
  assert.equal(S.leaderboard("pr:expert:time:all").find((r) => r.id === u.id).gameId, 3);
});

test("the weekly cup only counts runs since Monday, and challenges count clean wins", () => {
  const thursday = Date.UTC(2026, 11, 31, 12);
  const rows = [{ gameId: 1, mode: "expert", verified: true, time: 50, created: Date.UTC(2026, 11, 27) }, { gameId: 2, mode: "expert", verified: true, time: 80, created: Date.UTC(2026, 11, 28, 1) }];
  assert.equal(Runs.score(rows, "expert", "time", "cup", thursday).gameId, 2);
  const { u } = addPlayer(S, "challenger"), g = start(u, "expert"); finish(u, g);
  assert.equal(u.counters.weekly.noFlagWins, 1);
  assert.equal(u.counters.weekly.expertWins, 1);
});

test("old accounts missing newer fields can still finish a game", () => {
  const { u } = addPlayer(S, "veteran");
  for (const k of ["history", "records", "replays"]) delete u[k];
  const g = start(u, "beginner"); finish(u, g);
  assert.equal(g.status, "won");
});

test("many Redis writes go out as one request, and errors inside it are raised", async () => {
  const calls = [];
  const fake = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => (calls.length === 1 ? [{ result: "OK" }, { result: 1 }] : [{ error: "WRONGTYPE" }]) };
  };
  const R = loadServer({ UPSTASH_REDIS_REST_URL: "https://example.invalid/", UPSTASH_REDIS_REST_TOKEN: "t" }, fake);
  assert.deepEqual(await R.redisPipe([["HSET", "a", "1", "2"], ["ZADD", "b", "1", "2"]]), ["OK", 1]);
  assert.equal(calls.length, 1, "two commands, one HTTP request");
  assert.equal(calls[0].url, "https://example.invalid/pipeline");
  await assert.rejects(() => R.redisPipe([["X"], ["Y"]]), /WRONGTYPE/);
});

test("a replay read twice only reaches storage once, and the cache stays small", async () => {
  let reads = 0;
  const fake = async (_url, opts) => {
    const cmd = JSON.parse(opts.body);
    if (cmd[0] === "HGET") reads++;
    return { ok: true, json: async () => ({ result: cmd[0] === "HGET" ? JSON.stringify({ gameId: Number(cmd[2]), frames: [] }) : "OK" }) };
  };
  const R = loadServer({ UPSTASH_REDIS_REST_URL: "https://example.invalid", UPSTASH_REDIS_REST_TOKEN: "t" }, fake);
  const u = { id: "x", replays: [] };
  assert.equal((await R.findReplay(u, "5")).gameId, 5);
  assert.equal((await R.findReplay(u, "5")).gameId, 5);
  assert.equal(reads, 1, "second read came from memory");
  for (let i = 0; i < 150; i++) await R.findReplay(u, String(1000 + i));
  assert.ok(R.replayCache.size <= 100, "cache is capped");
});

test("boards of players who left are dropped, expired invites too", () => {
  const { u } = addPlayer(S, "ghost");
  const g = start(u, "beginner");
  g.started = Date.now() - 3 * 60 * 60 * 1000;
  S.sockets.delete(u.id);
  S.invites.set("old", { from: u.id, mode: "beginner", until: Date.now() - 1 });
  S.invites.set("live", { from: u.id, mode: "beginner", until: Date.now() + 30000 });
  assert.equal(S.sweep(), 1);
  assert.equal(S.games.has(u.id), false);
  assert.deepEqual([...S.invites.keys()], ["live"]);
});

test("a scripted click rate leaves a run unranked, and a human rate does not", () => {
  assert.equal(Runs.plausible(30, 100, 60), true);
  assert.equal(Runs.plausible(30, 100, 30 * (Runs.MAX_CLICKS_PER_SECOND + 5)), false);
  assert.equal(Runs.plausible(30, 100, 0), true, "runs without a click count are not judged on it");
});

test("a new account starts with the welcome grant and sees its paid wins left", () => {
  const { u, out } = addPlayer(S, "rookie");
  assert.ok(u.gold >= ECON.welcome.gold, "welcome gold");
  assert.equal(u.iron, ECON.welcome.iron);
  S.sendMe(u);
  const me = out.filter((m) => m.t === "me").pop();
  assert.equal(me.economy.paidToday.expert, ECON.modes.expert.dailyPaidWins);
  const g = start(u, "expert"); finish(u, g);
  S.sendMe(u);
  assert.equal(out.filter((m) => m.t === "me").pop().economy.paidToday.expert, ECON.modes.expert.dailyPaidWins - 1);
});

test("every number style can be equipped, and a bad one falls back to classic", () => {
  const { u } = addPlayer(S, "stylist");
  for (const id of Object.keys(S.NUM_STYLES)) {
    S.handlers.equip(u, { kind: "numStyle", id });
    assert.equal(u.numStyle, id);
  }
  S.handlers.equip(u, { kind: "numStyle", id: "nonsense" });
  assert.notEqual(u.numStyle, "nonsense");
  u.numStyle = "nonsense";
  S.migrate(u);
  assert.equal(u.numStyle, "classic");
});

test("personal bests: nothing on a first win, then only the stats that were beaten", () => {
  const Runs = require("../lib/runs"), u = { history: [] };
  assert.deepEqual(Runs.personalBests(u, "expert", { gameId: 1, time: 100, bv: 150, clicks: 150, zini: 100 }), []);
  assert.deepEqual(Runs.personalBests(u, "expert", { gameId: 2, time: 120, bv: 150, clicks: 120, zini: 100 }), ["eff", "zne"]);
  assert.deepEqual(Runs.personalBests(u, "expert", { gameId: 2, time: 120, bv: 150, clicks: 120, zini: 100 }), []);
  // older runs count too, worked out from their clicks because their saved efficiency was capped at 100
  const old = { history: [{ gameId: 5, mode: "expert", verified: true, time: 90, bv: 150, clicks: 100, eff: 100 }] };
  assert.ok(!Runs.personalBests(old, "expert", { gameId: 6, time: 95, bv: 150, clicks: 110, zini: 100 }).includes("eff"));
});
