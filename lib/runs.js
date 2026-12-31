"use strict";
// Run records, history and the statistics computed from them.
const HISTORY_LIMIT = 500;
const MAX_CURSOR = 6000;
const MODES = ["beginner", "intermediate", "expert", "ng_beginner", "ng_intermediate", "ng_expert"];

// Generous limits: no person gets near them, scripted play does. A run that fails one is
// left off the record boards and paid nothing. Nobody is banned, warned or punished for it.
const MAX_CLICKS_PER_SECOND = 25;
const plausible = (time, bv, clicks = 0) =>
  time >= 0.4 && bv / time <= 12 && (!clicks || clicks / time <= MAX_CLICKS_PER_SECOND);

// Appends a batch of [ms, x, y] cursor samples. `clientNow` lets us move the browser's clock onto ours.
function addCursor(g, points, clientNow, now = Date.now()) {
  if (g.status !== "playing" || !Array.isArray(points) || !Number.isFinite(clientNow)) return;
  const elapsed = now - g.started, shift = elapsed - clientNow;
  g.cursor ||= [];
  for (const p of points.slice(0, 400)) {
    if (g.cursor.length >= MAX_CURSOR) { g.cursorTruncated = true; return; }
    if (!Array.isArray(p) || p.length < 3 || !p.every(Number.isFinite)) continue;
    const last = g.cursor.length ? g.cursor[g.cursor.length - 1][0] : 0;
    const t = Math.round(Math.min(elapsed, Math.max(last, p[0] + shift)));
    const x = Math.round(Math.min(g.w + 1, Math.max(-1, p[1])) * 100) / 100;
    const y = Math.round(Math.min(g.h + 1, Math.max(-1, p[2])) * 100) / 100;
    g.cursor.push([t, x, y]);
  }
}

function addHistory(u, entry) {
  u.history = [entry, ...(u.history || []).filter((r) => r.gameId !== entry.gameId)].slice(0, HISTORY_LIMIT);
}

// per-mode lifetime counters, kept separately so they survive the history limit
function addRecord(u, mode, result) {
  u.records ||= {};
  const r = (u.records[mode] ||= { wins: 0, losses: 0, abandoned: 0 });
  r[result === "Won" ? "wins" : result === "Lost" ? "losses" : "abandoned"]++;
}

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const round = (v) => Math.round(v * 100) / 100;

function summary(history = []) {
  const out = {};
  for (const mode of [...MODES, "daily"]) {
    const all = history.filter((r) => r.mode === mode);
    const wins = all.filter((r) => r.verified);
    const times = wins.map((r) => r.time);
    const last = times.slice(0, 12);
    out[mode] = {
      played: all.length,
      wins: all.filter((r) => r.result === "Won").length,
      best: times.length ? Math.min(...times) : null,
      average: times.length ? round(mean(times)) : null,
      avg5: times.length >= 5 ? round(mean(times.slice(0, 5))) : null,
      spread: last.length >= 3 ? round(Math.sqrt(mean(last.map((t) => (t - mean(last)) ** 2)))) : null,
      bestBvs: wins.length ? Math.max(...wins.map((r) => r.bvs)) : null,
      bestEff: wins.length ? Math.max(...wins.map((r) => r.eff)) : null,
    };
  }
  return out;
}

// One player's score for a leaderboard such as "pr:expert:avg5:week". Returns null when they have none.
const METRICS = { time: true, avg5: true, bvs: false, eff: false, wins: false }; // true = lower is better
const PERIODS = { cup: 7, all: 0, month: 30, week: 7 };
function score(history, mode, metric, period, now = Date.now()) {
  if (!MODES.includes(mode) || !Object.hasOwn(METRICS, metric) || !Object.hasOwn(PERIODS, period)) return null;
  // the weekly cup starts Monday 00:00 UTC, matching the weekly quests
  const since = period === "cup" ? (Math.floor((now / 86400000 + 3) / 7) * 7 - 3) * 86400000 : PERIODS[period] ? now - PERIODS[period] * 86400000 : 0;
  const wins = (history || []).filter((r) => r.mode === mode && r.verified && r.created >= since);
  if (!wins.length) return null;
  if (metric === "wins") return { value: wins.length, gameId: null };
  if (metric === "avg5") {
    if (wins.length < 5) return null;
    return { value: round(mean(wins.slice(0, 5).map((r) => r.time))), gameId: null };
  }
  const better = metric === "time" ? (a, b) => a.time < b.time : (a, b) => a[metric] > b[metric];
  const best = wins.reduce((a, b) => (better(b, a) ? b : a));
  return { value: best[metric], gameId: best.gameId };
}

// The rates a win is judged on. They are worked out from the raw numbers, so older runs are treated the same way.
function rates({ time, bv, clicks, zini }) {
  const n = Math.max(1, clicks || 0), bvs = bv / time;
  return {
    time, bvs: round(bvs), cps: round(n / time), eff: Math.round((bv / n) * 100),
    zne: zini ? Math.round((zini / n) * 100) : null,
    rqp: bvs ? round(time / bvs) : null,
    ios: time > 1 && bv > 1 ? round(Math.log(bv) / Math.log(time)) : null,
  };
}
const LOWER_IS_BETTER = new Set(["time", "rqp"]);

// Updates the player's bests for this board and returns the names of the ones this win beat.
// The first win on a board has nothing to beat, so it sets the marks without counting as a record.
function personalBests(u, mode, run) {
  u.pbs ||= {};
  let best = u.pbs[mode];
  const better = (k, a, b) => (LOWER_IS_BETTER.has(k) ? a < b : a > b);
  const merge = (r) => { for (const [k, v] of Object.entries(r)) if (v != null && (best[k] == null || better(k, v, best[k]))) best[k] = v; };
  if (!best) { best = u.pbs[mode] = {}; (u.history || []).filter((r) => r.mode === mode && r.verified && r.gameId !== run.gameId).forEach((r) => merge(rates(r))); }
  const now = rates(run), beaten = Object.keys(now).filter((k) => now[k] != null && best[k] != null && better(k, now[k], best[k]));
  merge(now);
  return beaten;
}

// Extra numbers for the results panel, taken from the recorded moves and mouse path.
function details(g, run) {
  const frames = g.replayFrames || [], seen = new Set(), opened = (f) => f[1].length;
  let openings = 0, pause = 0;
  for (let i = 0; i < g.w * g.h; i++) {
    if (g.board.mine[i] || g.board.num[i] || seen.has(i)) continue;
    openings++;
    const stack = [i]; seen.add(i);
    while (stack.length) {
      const c = stack.pop(), x = c % g.w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const n = c + dy * g.w + dx;
        if (x + dx < 0 || x + dx >= g.w || n < 0 || n >= g.w * g.h || seen.has(n) || g.board.mine[n] || g.board.num[n]) continue;
        seen.add(n); stack.push(n);
      }
    }
  }
  frames.forEach((f, i) => { if (i) pause = Math.max(pause, f[0] - frames[i - 1][0]); });
  const path = (g.cursor || []).reduce((sum, p, i, all) => sum + (i ? Math.hypot(p[1] - all[i - 1][1], p[2] - all[i - 1][2]) : 0), 0);
  const { zne, rqp, ios } = rates(run);
  return { zne, rqp, ios, openings, pause: round(pause / 1000), biggest: frames.reduce((a, f) => Math.max(a, opened(f)), 0), path: Math.round(path) };
}

module.exports = { rates, personalBests, details, MAX_CLICKS_PER_SECOND, HISTORY_LIMIT, MAX_CURSOR, plausible, addCursor, addHistory, addRecord, summary, score, METRICS };
