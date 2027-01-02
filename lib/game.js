"use strict";
// One game, held by the server: the player's browser only learns what has been opened.
const B = require("./board");
const LEVELS = { beginner: { w: 9, h: 9, m: 10 }, intermediate: { w: 16, h: 16, m: 40 }, expert: { w: 30, h: 16, m: 99 } };
// boards with less 3BV than this were mostly luck, so their times do not rank
const MIN_3BV = { beginner: 5, intermediate: 30, expert: 100 };
const MAX_ACTIONS = 3000, MAX_PATH = 60000;

class Game {
  constructor(level, mode, theme, now, size) {
    Object.assign(this, { level, mode, ...(LEVELS[level] || size), themes: [[0, theme]], board: null, actions: [], path: [], state: "ready", started: 0, last: 0, created: now });
  }
  // replay times come from the player's clock, kept in order and never ahead of the server's
  clock(t, now) {
    const real = this.started ? now - this.started : 0;
    this.last = Math.max(this.last, Math.min(real + 1500, Math.max(0, Math.round(Number(t)) || 0)));
    return this.last;
  }
  // a: o = open, f = flag, c = chord. Returns what changed, or null when nothing did.
  // made: a board prepared for the first click, or null when there is none; left out, one is made on the spot
  act(a, i, t, now, on) {
    if (!["ready", "playing"].includes(this.state) || !Number.isInteger(i) || i < 0 || i >= this.w * this.h || this.actions.length >= MAX_ACTIONS) return null;
    if (!this.board) {
      if (a !== "o") return null;
      this.board = (this.mode === "ng" && (this.made !== undefined ? this.made : B.noGuess(this.w, this.h, this.m, i))) || null;
      // if no board without a guess turned up in time, say so instead of passing off an ordinary one
      if (!this.board) { if (this.mode === "ng") this.mode = "g"; this.board = B.random(this.w, this.h, this.m, i, Math.random, false); }
      this.state = "playing"; this.started = now;
    }
    const g = this.board;
    let targets = [];
    // the square may have opened while this click was on its way: then it is a chord
    if (a === "o" && g.open[i]) a = "c";
    if (a === "f") {
      if (g.open[i] || (on !== undefined && Boolean(on) === Boolean(g.flag[i]))) return null;
      g.flag[i] ^= 1;
    } else if (a === "o") {
      if (g.open[i] || g.flag[i]) return null;
      targets = [i];
    } else if (a === "c") {
      const near = B.around(g, i);
      if (!g.open[i] || near.filter((j) => g.flag[j]).length !== B.number(g, i)) return null;
      targets = near.filter((j) => !g.open[j] && !g.flag[j]);
      if (!targets.length) return null;
    } else return null;
    const time = this.clock(t, now), opened = [];
    const hit = targets.find((j) => g.mine[j]);
    if (hit !== undefined) this.state = "lost";
    else {
      for (const j of targets) for (const k of B.reveal(g, j)) opened.push([k, B.number(g, k)]);
      if (g.open.every((o, j) => o || g.mine[j])) this.state = "won";
    }
    const record = { t: time, a, i };
    if (a === "f") record.on = g.flag[i];
    if (opened.length) record.c = opened;
    if (hit !== undefined) record.hit = hit;
    this.actions.push(record);
    if (this.state !== "playing") this.ms = Math.max(1, now - this.started);
    return { ...record, state: this.state, mode: this.mode, ms: this.ms, mines: this.state === "playing" ? undefined : this.mines() };
  }
  mines() { return this.board.mine.flatMap((m, i) => (m ? [i] : [])); }
  // mouse samples: [time, x, y, button held], in squares from the board's top left corner
  move(samples, now) {
    if (!Array.isArray(samples)) return;
    const n = (v) => Math.max(-40, Math.min(70, Math.round(Number(v) * 100) / 100 || 0));
    for (const s of samples.slice(0, 400)) {
      if (this.path.length >= MAX_PATH || !Array.isArray(s)) return;
      this.path.push([Math.min(Math.max(0, Math.round(Number(s[0])) || 0), (this.started ? now - this.started : 0) + 1500), n(s[1]), n(s[2]), s[3] ? 1 : 0]);
    }
  }
  theme(value, t, now) { if (this.themes.length < 20) this.themes.push([this.clock(t, now), value]); }
  // the squares a board can be cleared in, at fewest left clicks
  bbbv() {
    const g = this.board, seen = new Set(); let total = 0;
    for (let i = 0; i < g.mine.length; i++) {
      if (g.mine[i] || seen.has(i) || B.number(g, i)) continue;
      total++; const stack = [i];
      while (stack.length) { const j = stack.pop(); if (seen.has(j)) continue; seen.add(j); if (!B.number(g, j)) stack.push(...B.around(g, j)); }
    }
    return total + g.mine.filter((m, i) => !m && !seen.has(i)).length;
  }
}
// the mouse path is stored as steps from one sample to the next, which is far smaller than the positions
function pack(path) {
  let t = 0, x = 0, y = 0;
  return path.flatMap(([a, b, c, d]) => { const X = Math.round(b * 100), Y = Math.round(c * 100), out = [a - t, X - x, Y - y, d]; t = a; x = X; y = Y; return out; });
}
function unpack(flat) {
  const path = []; let t = 0, x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 4) path.push([(t += flat[i]), (x += flat[i + 1]) / 100, (y += flat[i + 2]) / 100, flat[i + 3]]);
  return path;
}
module.exports = { Game, LEVELS, MIN_3BV, pack, unpack };
