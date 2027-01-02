"use strict";
// No-guess boards take a while to find, so a second thread keeps some ready and the first click never waits.
const { Worker, isMainThread, parentPort } = require("worker_threads");
const B = require("./board");

// every square a board can be finished from without guessing: try each opening once
function starts(g) {
  const good = new Set(), seen = new Set();
  for (let i = 0; i < g.mine.length; i++) {
    if (g.mine[i] || seen.has(i) || B.number(g, i)) continue;
    const empty = [i]; seen.add(i);
    for (let k = 0; k < empty.length; k++) for (const j of B.around(g, empty[k])) if (!seen.has(j) && !g.mine[j] && !B.number(g, j)) { seen.add(j); empty.push(j); }
    if (B.solvable(g, i)) empty.forEach((j) => good.add(j));
  }
  return good;
}
if (!isMainThread && require("worker_threads").workerData === "pool") parentPort.on("message", ({ level, w, h, m, job, start, limit }) => {
  if (job) return parentPort.postMessage({ job, mine: B.noGuess(w, h, m, start, Math.random, limit)?.mine || null });
  const g = B.noGuess(w, h, m, Math.floor(Math.random() * w * h), Math.random, 60000);
  parentPort.postMessage({ level, mine: g && g.mine, good: g && starts(g) });
});

class Pool {
  constructor(levels, size = 12) {
    this.levels = levels; this.ready = Object.fromEntries(Object.keys(levels).map((k) => [k, []]));
    this.worker = new Worker(__filename, { workerData: "pool" });
    this.worker.on("message", ({ level, mine, good }) => (mine ? this.ready[level].push({ mine, good }) : this.ask(level)));
    this.worker.on("error", (e) => console.error("board maker stopped:", e.message));
    this.worker.unref();
    // boards for one certain square, such as custom sizes, are made on a thread of their own
    this.jobs = new Map(); this.job = 0; this.side = new Worker(__filename, { workerData: "pool" }); this.side.unref();
    this.side.on("message", ({ job, mine }) => { this.jobs.get(job)?.(mine); this.jobs.delete(job); });
    this.side.on("error", (e) => { console.error("custom board maker stopped:", e.message); this.side = null; this.jobs.forEach((done) => done(null)); this.jobs.clear(); });
    for (let k = 0; k < size; k++) for (const level of Object.keys(levels)) this.ask(level);
  }
  ask(level) { this.worker.postMessage({ level, ...this.levels[level] }); }
  // a board that can be finished from this square, mirrored if that makes one fit; null when none does
  take(level, start) {
    const { w, h } = this.levels[level], list = this.ready[level];
    for (let k = 0; k < list.length; k++) for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const from = (i) => { const x = i % w, y = (i / w) | 0; return (fy ? h - 1 - y : y) * w + (fx ? w - 1 - x : x); };
      if (!list[k].good.has(from(start))) continue;
      const [b] = list.splice(k, 1); this.ask(level);
      return { w, h, mine: b.mine.map((_, i) => b.mine[from(i)]), open: Array(w * h).fill(0), flag: Array(w * h).fill(0) };
    }
    return null;
  }
  // null when no board without a guess turns up in time, or too many players are waiting already
  async make(w, h, m, start, limit = 2500) {
    if (!this.side || this.jobs.size >= 3) return null;
    const mine = await new Promise((done) => { this.jobs.set(++this.job, done); this.side.postMessage({ job: this.job, w, h, m, start, limit }); });
    return mine && { w, h, mine, open: Array(w * h).fill(0), flag: Array(w * h).fill(0) };
  }
  stop() { return Promise.all([this.worker.terminate(), this.side?.terminate()]); }
}
module.exports = { Pool, starts };
