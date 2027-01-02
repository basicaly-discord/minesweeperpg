"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const S = require("../public/js/solver"), Lesson = require("../public/js/lesson"), { PATTERNS, SKILLS } = require("../public/js/patterns");

test("every lesson board, turned every way, is provable and teaches its own pattern", () => {
  for (const p of PATTERNS) for (const rows of p.boards) for (let way = 0; way < 8; way++) {
    const l = Lesson.build(Lesson.turn(rows, way)), where = `${p.id} ${rows.join("/")} ${way}`;
    assert.ok(l.safe.size + l.mines.size, where);
    assert.ok(l.by.has(p.skill), `${where} uses ${[...l.by]}`);
    for (const i of l.safe) assert.equal(l.game.mine[i], 0, where);
    for (const i of l.mines) assert.equal(l.game.mine[i], 1, where);
  }
});
test("the step-by-step explanation reaches every answer", () => {
  for (const p of PATTERNS) {
    const l = Lesson.build(p.boards[0]), steps = Lesson.steps(p.boards[0]), last = steps[steps.length - 1];
    assert.deepEqual([last.safe.length, last.mines.length], [l.safe.size, l.mines.size], p.id);
  }
  assert.equal(new Set(PATTERNS.map((p) => p.id)).size, PATTERNS.length);
});
test("the solver never calls a mine safe or a safe square a mine", () => {
  let seed = 11; const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0; t < 600; t++) {
    const g = S.random(9, 9, 10 + (t % 8), Math.floor(rand() * 81), rand); S.reveal(g, g.start);
    const known = new Set();
    for (let more = true; more; ) {
      more = false;
      for (const d of S.deduce(g, known)) {
        for (const i of d.safe) { assert.equal(g.mine[i], 0, d.id); if (!g.open[i]) { S.reveal(g, i); more = true; } }
        for (const i of d.mines) { assert.equal(g.mine[i], 1, d.id); if (!known.has(i)) { known.add(i); more = true; } }
        if (more) break;
      }
    }
  }
});
test("practice boards can be made for every pattern, without guesses", () => {
  let seed = 5; const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const id of Object.keys(SKILLS)) {
    const made = S.generate(9, 9, 10, id, 4000, rand);
    assert.ok(made, id); assert.ok(S.solve(made.game).solved, id);
    if (id !== "clear" && id !== "count") assert.ok(S.deduce({ ...made.game, open: made.moment.open }, new Set(made.moment.known)).some((d) => d.id === id), id);
  }
});
test("the server serves the site and nothing above it", async (t) => {
  const server = require("../server"); await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const get = (u) => fetch(`http://127.0.0.1:${server.address().port}${u}`, { redirect: "manual" });
  for (const u of ["/", "/js/app.js", "/img/classic-dark.png", "/play/google992d1737a67504a2.html"]) assert.equal((await get(u)).status, 200, u);
  for (const u of ["/server.js", "/%2e%2e%2fpackage.json", "/play", "/users/abc"]) assert.equal((await get(u)).status, 302, u);

  const version = require("../package.json").version;
  assert.ok(fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8").includes(`BVForge v${version}`));
});
