"use strict";
// Looks at a finished game for signs of a program playing. It only reports; people decide.
const { Worker, isMainThread, parentPort } = require("worker_threads");
const B = require("./board");
const Guesses = require("../public/js/guesses");
const Elo = require("./elo");

// r: { w, h, mines, actions, path, ms, won, bbbv, touch }
function movement(r) {
  const found = [], { actions, path } = r, s = r.ms / 1000, add = (kind, text) => found.push({ kind, text });
  const moves = actions.length;

  /* clicking speed */
  let peak = 0;
  for (let a = 0, b = 0; b < moves; b++) { while (actions[b].t - actions[a].t >= 1000) a++; peak = Math.max(peak, b - a + 1); }
  if (peak >= 16) add("speed", `${peak} useful clicks within one second`);
  else if (moves >= 25 && moves / s >= 9) add("speed", `${(moves / s).toFixed(1)} useful clicks per second for the whole game`);
  if (r.won && ((r.bbbv >= 100 && r.bbbv / s > 6.5) || (r.bbbv >= 30 && r.bbbv / s > 9))) add("3bv", `${(r.bbbv / s).toFixed(1)} 3BV/s on a board of ${r.bbbv} 3BV`);

  /* clockwork: people never leave the same gap between clicks */
  const gaps = actions.slice(1).map((a, k) => a.t - actions[k].t);
  if (gaps.length >= 20) {
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length, spread = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length);
    if (mean > 0 && spread / mean < 0.12) add("rhythm", `clicks ${Math.round(mean)}ms apart with almost no variation`);
  }

  /* routes between clicks at least three squares apart; taps on a touch screen have none */
  if (!r.touch) {
    let legs = 0, straight = 0, jumps = 0, k = 0, from = null;
    for (const a of actions) {
      const between = [];
      while (k < path.length && path[k][0] <= a.t) between.push(path[k++]);
      const to = between.at(-1) || from;
      if (from && to) {
        const dx = to[1] - from[1], dy = to[2] - from[2], length = Math.hypot(dx, dy);
        if (length >= 3) {
          legs++;
          // only points on the way, not the ones already at either end
          const mid = between.filter((p) => Math.hypot(p[1] - from[1], p[2] - from[2]) > 0.3 && Math.hypot(p[1] - to[1], p[2] - to[2]) > 0.3);
          if (!mid.length) jumps++;
          else if (mid.length >= 3 && Math.max(...mid.map((p) => Math.abs((p[1] - from[1]) * dy - (p[2] - from[2]) * dx) / length)) < 0.05) straight++;
        }
      }
      from = to;
    }
    if (legs >= 10 && straight / legs >= 0.7) add("route", `${straight} of ${legs} long mouse moves were perfectly straight`);
    if (legs >= 10 && jumps / legs >= 0.6) add("jump", `the mouse jumped without moving in ${jumps} of ${legs} long moves`);
  }
  return found;
}

// risky squares opened with no time to think
function hasty(r) {
  const { w, h, actions } = r, total = r.mines.length, mine = new Set(r.mines), g = { w, h };
  const nums = Array.from({ length: w * h }, (_, i) => B.around(g, i).filter((j) => mine.has(j)).length);
  const open = new Set(), flags = new Set(); let quick = 0, tried = 0, before = 0;
  for (const a of actions) {
    if (a.a === "f") { a.on ? flags.add(a.i) : flags.delete(a.i); before = a.t; continue; }
    if (open.size && a.a === "o" && a.t - before < 200 && tried < 40) {
      // most quick clicks are on squares one number proves safe; only the rest need the slow check
      const known = new Set(), sure = new Set();
      for (let again = true; again; ) {
        again = false;
        for (const i of open) {
          if (!nums[i]) continue;
          const near = B.around(g, i).filter((j) => !open.has(j)), rest = near.filter((j) => !known.has(j) && !sure.has(j)), left = nums[i] - near.filter((j) => known.has(j)).length;
          if (rest.length && (left === 0 || left === rest.length)) { rest.forEach((j) => (left ? known : sure).add(j)); again = true; }
        }
      }
      if (!sure.has(a.i)) {
        tried++;
        try { const p = Guesses.solve({ w, h, total, nums, open, safe: new Set() }, { nodes: 60000 }); if ((p.risk.get(a.i) ?? p.outside) >= 0.3) quick++; } catch (e) { if (!(e instanceof RangeError)) throw e; }
      }
    }
    for (const [i] of a.c || []) open.add(i);
    before = a.t;
  }
  return quick >= 3 ? [{ kind: "guess", text: `${quick} risky guesses made in under 0.2 seconds each` }] : [];
}
// Every press on the board as it happens, useful or not: [time, how long it was held, button].
function clicking(taps) {
  const found = [], most = (ms) => { let best = 0; for (let a = 0, b = 0; b < taps.length; b++) { while (taps[b][0] - taps[a][0] >= ms) a++; best = Math.max(best, b - a + 1); } return best; };
  const second = most(1000), three = most(3000);
  if (second >= 18) found.push({ kind: "clicker", text: `${second} clicks within one second` });
  else if (three >= 39) found.push({ kind: "clicker", text: `${(three / 3).toFixed(0)} clicks per second for three seconds` });
  // a finger needs time to go down and up; a program does not
  for (let k = 20; k <= taps.length; k++) {
    const run = taps.slice(k - 20, k), holds = run.map((t) => t[1]).filter((h) => h >= 0).sort((a, b) => a - b), took = run[19][0] - run[0][0];
    if (took <= 2500 && holds.length >= 15 && holds[holds.length >> 1] <= 12) { found.push({ kind: "hold", text: `quick clicks held down for only ${holds[holds.length >> 1]}ms each` }); break; }
  }
  const one = taps.filter((t) => t[2] === 0);
  for (let k = 31; k <= one.length; k++) {
    const gaps = one.slice(k - 31, k).map((t, i, all) => (i ? t[0] - all[i - 1][0] : 0)).slice(1), mean = gaps.reduce((a, b) => a + b, 0) / 30;
    if (mean > 0 && mean < 250 && Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / 30) / mean < 0.04) { found.push({ kind: "steady", text: `30 clicks in a row exactly ${Math.round(mean)}ms apart` }); break; }
  }
  return found;
}
const inspect = (r) => (r.actions.length < 8 ? [] : [...movement(r), ...hasty(r)]);

if (!isMainThread && require("worker_threads").workerData === "watch") parentPort.on("message", ({ id, round, judge }) => { let found = judge ? null : []; try { found = judge ? Elo.judge(round) : inspect(round); } catch (e) { console.error("check failed:", e.message); } parentPort.postMessage({ id, found }); });
// the same check on its own thread, so nobody's game waits for it
class Watch {
  constructor() {
    this.waiting = new Map(); this.id = 0; this.worker = new Worker(__filename, { workerData: "watch" }); this.worker.unref();
    this.worker.on("message", ({ id, found }) => { this.waiting.get(id)?.(found); this.waiting.delete(id); });
    this.worker.on("error", (e) => { console.error("watcher stopped:", e.message); this.worker = null; this.waiting.forEach((done) => done(null)); this.waiting.clear(); });
  }
  ask(message) { return !this.worker || this.waiting.size > 50 ? Promise.resolve(null) : new Promise((done) => { this.waiting.set(++this.id, done); this.worker.postMessage({ id: this.id, ...message }); }); }
  async check(round) { return (await this.ask({ round })) || []; }
  judge(round) { return this.ask({ round, judge: true }); } // null when it could not be done
  stop() { return this.worker?.terminate(); }
}
module.exports = { Watch, inspect, clicking };
