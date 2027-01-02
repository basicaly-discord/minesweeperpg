"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const Elo = require("../lib/elo"), Guesses = require("../public/js/guesses"), B = require("../lib/board"), { LEVELS } = require("../lib/game");
const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
// plays a board without regard for safety; stops at the first mine when asked to
function played(level, seed, blind) {
  const { w, h, m } = LEVELS[level], rand = seeded(seed), start = Math.floor((w * h) / 2), g = B.random(w, h, m, start, rand), actions = []; let t = 0;
  const go = (i) => { const a = { t, a: "o", i }; if (g.mine[i]) a.hit = i; else a.c = B.reveal(g, i).map((j) => [j, B.number(g, j)]); actions.push(a); t += 300; return !g.mine[i]; };
  go(start); let alive = true;
  while (alive && g.open.some((o, i) => !o && !g.mine[i])) { const left = g.open.flatMap((o, i) => (!o && (blind || !g.mine[i]) ? [i] : [])); alive = go(left[Math.floor(rand() * left.length)]); }
  return { w, h, mines: g.mine.flatMap((x, i) => (x ? [i] : [])), actions, path: [], ms: Math.max(300, t), won: alive };
}
test("the judge agrees with the slower guess finder on every guess", async () => {
  let seen = 0;
  for (const level of ["beginner", "intermediate"]) for (let seed = 1; seed <= 12; seed++) {
    const r = played(level, seed), a = Elo.judge(r, 1e7), b = await Guesses.find(r); if (a.unknown || b.skipped) continue;
    assert.equal(a.guesses.length, b.moves.length, `${level} ${seed}`);
    a.guesses.forEach((x, k) => { const y = b.moves[k]; assert.equal(x.i, y.i); assert.ok(Math.abs(x.risk - y.risk) < 1e-6, `${x.risk} ${y.risk}`); assert.ok(Math.abs(x.best - y.best) < 1e-6); assert.equal(x.kind === "forced", y.forced); seen++; });
  }
  assert.ok(seen > 50);
});
test("expert games are judged quickly", () => { const t = Date.now(); let unknown = 0; for (let s = 1; s <= 5; s++) unknown += Elo.judge(played("expert", s)).unknown; console.log(`5 expert games in ${Date.now() - t}ms, ${unknown} moves too complicated`); assert.ok(Date.now() - t < 20000); });

const win = (level, bbbv, secs, more) => ({ ...LEVELS[level], level, mines: Array.from({ length: LEVELS[level].m }, (_, i) => i), actions: Array(bbbv).fill({}), path: [], ms: secs * 1000, won: true, ranked: true, bbbv, ...more });
const points = (r, elo, guesses = []) => Elo.score(r, elo, { guesses });
test("wins: a slow beginner board is +1, harder boards, speed and efficiency pay more, and easy boards run dry", () => {
  const slow = { actions: Array(40).fill({}) };
  assert.equal(points(win("beginner", 15, 150, slow), 100).change, 1);
  const beg = points(win("beginner", 15, 10), 100).change, int = points(win("intermediate", 64, 40), 100).change, exp = points(win("expert", 170, 80), 100).change; assert.ok(1 < beg && beg < int && int < exp, `${beg} ${int} ${exp}`);
  assert.ok(points(win("expert", 170, 40), 1000).change > points(win("expert", 170, 170), 1000).change);
  assert.ok(points(win("expert", 170, 80), 1000).change > points(win("expert", 170, 80, { actions: Array(300).fill({}) }), 1000).change);
  assert.equal(points(win("beginner", 15, 3), 700).change, 0); assert.match(points(win("beginner", 15, 3), 700).lines[0][1], /harder/);
  assert.equal(points(win("beginner", 2, 1, { ranked: false }), 100).change, 0);
  assert.ok(points(win("beginner", 400, 200, { level: "custom", w: 30, h: 20, mines: Array.from({ length: 200 }, (_, i) => i) }), 1000).lines.some(([n, t]) => n === 5 && /Extreme/.test(t)));
});
test("a master needs a master's pace: steady slow wins do not get there", () => {
  const climb = (v) => { let elo = 100; for (let k = 0; k < 1500; k++) elo += points(win("expert", 170, 170 / v), elo).change; return elo; };
  const [one, three, five] = [1, 3, 5].map(climb); console.log("after 1500 expert wins at 1, 3 and 5 3BV/s:", one, three, five); assert.ok(one < 1000 && one < three && three < 2000 && five >= 2000);
});
test("lucky guesses next to a safe square cost points, and the reason names the square", () => {
  const r = win("expert", 170, 80), g = { t: 5000, i: 31, risk: 0.4, best: 0, kind: "avoidable", spot: 62 }, a = points(r, 500), b = points(r, 500, [g]);
  assert.equal(a.change - b.change, 2); assert.match(b.lines.at(-1)[1], /row 2, column 2 was 40% mine, and row 3, column 3 was guaranteed safe/);
  assert.ok(points(win("beginner", 15, 150), 100, Array(20).fill(g)).change >= 0);
});
test("losses: a 50/50 keeps the points so far, a guaranteed spot costs, and nobody drops below the start", () => {
  const loss = (elo, fatal, level = "expert") => { const r = played(level, 3); const g = { w: r.w, h: r.h, m: r.mines.length }; return points({ ...r, level, won: false, bbbv: 400, ms: 60000, ...g, mines: r.mines }, elo, [{ t: 9, i: 31, lost: true, ...fatal }]); };
  const even = loss(500, { kind: "forced", risk: 0.5, best: 0.5 }); assert.ok(even.change > 0); assert.match(even.lines[0][1], /50\/50.*keep the points for the \d+ of 400 3BV/);
  const worse = loss(500, { kind: "forced", risk: 0.5, best: 0.2 }); assert.ok(worse.change < even.change); assert.match(worse.lines.at(-1)[1], /better guess/);
  const safe = loss(500, { kind: "avoidable", risk: 0.3, best: 0, spot: 62 }); assert.equal(safe.change, -12); assert.match(safe.lines[0][1], /row 3, column 3 was guaranteed safe/);
  assert.ok(loss(1500, { kind: "mine", risk: 1, best: 0 }).change < safe.change); assert.equal(loss(100, { kind: "mine", risk: 1, best: 0 }).change, 0); assert.equal(loss(500, { kind: "unknown" }).change, 0);
});
test("sensible expert play can nearly always be judged", () => {
  // opens what is provably safe near the last click, as a person would, and only guesses when stuck
  let moves = 0, unknown = 0; const began = Date.now();
  for (let seed = 1; seed <= 6; seed++) {
    const { w, h, m } = LEVELS.expert, rand = seeded(seed), g = B.random(w, h, m, 255, rand), actions = [], known = new Set(); let t = 0, last = 255;
    const go = (i) => { actions.push({ t, a: "o", i, c: B.reveal(g, i).map((j) => [j, B.number(g, j)]) }); t += 300; last = i; }; go(255);
    while (g.open.some((o, i) => !o && !g.mine[i])) {
      let safe = [];
      for (let again = true; again && !safe.length; ) { again = false; for (let i = 0; i < w * h; i++) { if (!g.open[i]) continue; const near = B.around(g, i).filter((j) => !g.open[j]), left = B.number(g, i) - near.filter((j) => known.has(j)).length, rest = near.filter((j) => !known.has(j)); if (!rest.length) continue; if (left === rest.length) { rest.forEach((j) => known.add(j)); again = true; } else if (!left) safe.push(...rest); } }
      const pool = safe.length ? safe : g.open.flatMap((o, i) => (!o && !g.mine[i] && B.around(g, i).some((j) => g.open[j]) ? [i] : [])), from = pool.length ? pool : g.open.flatMap((o, i) => (!o && !g.mine[i] ? [i] : []));
      go(from.sort((a, b) => Math.abs((a % w) - (last % w)) - Math.abs((b % w) - (last % w)))[0]);
    }
    moves += actions.length; unknown += Elo.judge({ w, h, mines: g.mine.flatMap((x, i) => (x ? [i] : [])), actions }).unknown;
  }
  console.log(`${unknown} of ${moves} moves could not be judged, ${Date.now() - began}ms`); assert.ok(unknown / moves < 0.02);
});
test("elo is saved, shown, held back while a game is reported, and given when an admin clears it", async () => {
  const crypto = require("crypto"), App = require("../lib/app"), Store = require("../lib/store"), store = Store.localStore();
  store.data["ms:users"] = Object.fromEntries(["X_x", "Bob"].map((n) => [n, { id: n, name: n, salt: "s", hash: crypto.scryptSync("secret123", "s", 32).toString("hex") }]));
  let now = 1e6, sus = false; const options = { secret: "k", clock: () => now, check: async () => (sus ? [{ kind: "speed", text: "fast" }] : []) }, app = await App.create(store, options);
  const join = async (name) => { const c = { ip: name, got: [], push: (m) => c.got.push(m) }; c.reply = await app.handle(c, { t: "login", name, pass: "secret123" }); return c; }, boss = await join("X_x"), bob = await join("Bob");
  assert.equal(bob.reply.elo, 100);
  const play = async (n) => {
    await app.handle(bob, { t: "new", n, level: "beginner", mode: "ng", theme: "dark" }); let r = await app.handle(bob, { t: "act", n, a: "o", i: 40, at: 0, path: [[0, 4, 4, 1], [0, 4, 4, 0], [0, 4, 4, 0]] });
    for (let i = 0; i < 81 && r.state === "playing"; i++) { if (bob.game.board.open[i] || bob.game.board.mine[i]) continue; now += 600; r = (await app.handle(bob, { t: "act", n, a: "o", i, at: bob.game.last + 600 })) || r; }
    await bob.saving; await app.checked(); return bob.got.filter((m) => m.t === "elo").at(-1);
  };
  const one = await play(1); assert.equal(one.before, 100); assert.ok(one.lines.length); assert.equal(one.after, 100 + one.change);
  const profile = async () => app.handle({}, { t: "profile", name: "Bob" }); assert.equal((await profile()).elo, one.after);
  sus = true; const two = await play(2), { id } = (await app.handle(boss, { t: "admin" })).reports[0]; assert.equal((await profile()).elo, one.after);
  if (two.change > 0) { assert.equal(two.held, true); await app.handle(boss, { t: "admin_dismiss", id }); assert.equal((await profile()).elo, one.after + two.change); }
  const again = await App.create(store, options); assert.equal((await again.handle({}, { t: "ratings" })).rows[0].name, "Bob");
});
