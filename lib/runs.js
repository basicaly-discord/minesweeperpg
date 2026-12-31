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

module.exports = { MAX_CLICKS_PER_SECOND, HISTORY_LIMIT, MAX_CURSOR, plausible, addCursor, addHistory, addRecord, summary, score, METRICS };
