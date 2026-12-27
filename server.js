"use strict";
// Minesweeper Online RPG - authoritative server. The browser never receives mine positions.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");

/* ---------------- storage ---------------- */
const db = { users: {}, clubs: {} };
const dirty = { users: new Set(), clubs: new Set() };
const touch = (u) => dirty.users.add(u.id);
const touchClub = (c) => dirty.clubs.add(c.id);

async function redis(cmd) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.status);
  return json.result;
}

async function loadDB() {
  if (REDIS_URL) {
    for (const table of ["users", "clubs"]) {
      const flat = (await redis(["HGETALL", "ms:" + table])) || [];
      for (let i = 0; i < flat.length; i += 2) db[table][flat[i]] = JSON.parse(flat[i + 1]);
    }
  } else if (fs.existsSync(DATA_FILE)) {
    Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, "utf8")));
  }
}

let saving = false;
async function flush() {
  if (saving || (!dirty.users.size && !dirty.clubs.size)) return;
  saving = true;
  const batch = { users: [...dirty.users], clubs: [...dirty.clubs] };
  dirty.users.clear();
  dirty.clubs.clear();
  try {
    if (REDIS_URL) {
      for (const table of ["users", "clubs"]) {
        const set = [], del = [];
        for (const id of batch[table]) {
          if (db[table][id]) set.push(id, JSON.stringify(db[table][id]));
          else del.push(id);
        }
        if (set.length) await redis(["HSET", "ms:" + table, ...set]);
        if (del.length) await redis(["HDEL", "ms:" + table, ...del]);
      }
    } else {
      fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify(db));
      fs.renameSync(DATA_FILE + ".tmp", DATA_FILE);
    }
  } catch (e) {
    console.error("save failed, will retry:", e.message);
    for (const t of ["users", "clubs"]) batch[t].forEach((id) => dirty[t].add(id));
  }
  saving = false;
}

/* ---------------- seasons, ranks, quests, shop ---------------- */
const SEASONS = {
  winter: { name: "Winter", token: "Snowflakes", theme: "frost" },
  spring: { name: "Spring", token: "Petals", theme: "blossom" },
  summer: { name: "Summer", token: "Shells", theme: "beach" },
  autumn: { name: "Autumn", token: "Leaves", theme: "harvest" },
};

function season(now = new Date()) {
  const m = now.getUTCMonth(), y = now.getUTCFullYear();
  const key = m === 11 || m < 2 ? "winter" : m < 5 ? "spring" : m < 8 ? "summer" : "autumn";
  const startYear = key === "winter" && m < 2 ? y - 1 : y;
  const endMonth = { winter: 2, spring: 5, summer: 8, autumn: 11 }[key];
  const endYear = key === "winter" ? startYear + 1 : startYear;
  return { id: `${startYear}-${key}`, key, ...SEASONS[key], ends: Date.UTC(endYear, endMonth, 1) };
}
const dayId = () => new Date().toISOString().slice(0, 10);
const weekId = () => "w" + Math.floor((Date.now() / 86400000 + 3) / 7); // weeks start Monday UTC

const RANKS = [[0, "Bronze"], [1100, "Silver"], [1250, "Gold"], [1400, "Platinum"], [1600, "Diamond"], [1800, "Master"], [2000, "Grandmaster"]];
const rankIndex = (r) => RANKS.reduce((a, [min], i) => (r >= min ? i : a), 0);
const rankName = (r) => RANKS[rankIndex(r)][1];

// scope, counter, goal, reward
const QUESTS = [
  { id: "d_win", scope: "daily", text: "Win 3 games", stat: "wins", goal: 3, gold: 60, iron: 2 },
  { id: "d_cells", scope: "daily", text: "Open 500 squares", stat: "cells", goal: 500, gold: 50, iron: 2 },
  { id: "d_floor", scope: "daily", text: "Clear 3 dungeon floors", stat: "floors", goal: 3, gold: 60, gems: 1 },
  { id: "w_int", scope: "weekly", text: "Win 10 Intermediate or Expert games", stat: "hardWins", goal: 10, gold: 300, gems: 3 },
  { id: "w_pvp", scope: "weekly", text: "Win 5 duels", stat: "pvpWins", goal: 5, gold: 250, gems: 3 },
  { id: "s_win", scope: "season", text: "Season: win 50 games", stat: "wins", goal: 50, tokens: 100 },
  { id: "s_floor", scope: "season", text: "Season: clear 40 dungeon floors", stat: "floors", goal: 40, tokens: 120 },
  { id: "s_cells", scope: "season", text: "Season: open 15,000 squares", stat: "cells", goal: 15000, tokens: 100 },
  { id: "s_duel", scope: "season", text: "Season: win 25 duels", stat: "pvpWins", goal: 25, tokens: 150 },
];
const scopeId = (scope) => (scope === "daily" ? dayId() : scope === "weekly" ? weekId() : season().id);

const SHOP = {
  dark: { name: "Night theme", type: "theme", cost: { gold: 400 } },
  matrix: { name: "Terminal theme", type: "theme", cost: { gems: 15 } },
  frost: { name: "Frost theme", type: "theme", cost: { tokens: 150 }, season: "winter" },
  blossom: { name: "Blossom theme", type: "theme", cost: { tokens: 150 }, season: "spring" },
  beach: { name: "Beach theme", type: "theme", cost: { tokens: 150 }, season: "summer" },
  harvest: { name: "Harvest theme", type: "theme", cost: { tokens: 150 }, season: "autumn" },
  t_sweeper: { name: 'Title "Sweeper"', type: "title", value: "Sweeper", cost: { gold: 200 } },
  t_nomad: { name: 'Title "Mine Walker"', type: "title", value: "Mine Walker", cost: { gems: 10 } },
  t_season: { name: "Seasonal title", type: "title", value: "season", cost: { tokens: 250 } },
};
const CRAFT = {
  radar: { name: "Radar Charm", text: "Opens one safe square (solo and dungeon only)", cost: { gold: 50, iron: 2 } },
  shield: { name: "Shield Charm", text: "Blocks one mine in the dungeon", cost: { gold: 80, iron: 3 } },
  pickaxe: { name: "Lucky Pickaxe", text: "Permanent: double gold from wins", cost: { gold: 150, iron: 5, gems: 2 }, once: true },
};

function pay(u, cost) {
  if (Object.entries(cost).some(([k, v]) => u[k] < v)) return false;
  for (const [k, v] of Object.entries(cost)) u[k] -= v;
  return true;
}

function newUser(name, pass) {
  const salt = crypto.randomBytes(16).toString("hex");
  return {
    id: crypto.randomBytes(8).toString("hex"), name, salt, hash: hashPass(pass, salt), tokenHash: "",
    elo: 1000, peak: 1000, level: 1, xp: 0, gold: 50, iron: 2, gems: 0, tokens: 0,
    radar: 1, shield: 0, pickaxe: false, owned: [], theme: "classic", title: "", club: "",
    season: season().id, counters: {}, claimed: {}, best: {}, seasonBest: {}, deepest: 0, seasonDeepest: 0,
    played: 0, won: 0, duelsWon: 0, duelsLost: 0, created: Date.now(),
  };
}
const hashPass = (p, salt) => crypto.scryptSync(p, salt, 32).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

// Lazy season rollover: pays last season's rank reward, soft-resets rating.
function refresh(u) {
  const s = season();
  if (u.season === s.id) return null;
  const tier = rankIndex(u.peak);
  const reward = u.played ? { gold: 100 * (tier + 1), gems: 2 * tier } : { gold: 0, gems: 0 };
  u.gold += reward.gold + u.tokens * 5;
  u.gems += reward.gems;
  u.tokens = 0;
  u.elo = Math.round(1000 + (u.elo - 1000) / 2);
  u.peak = u.elo;
  u.seasonBest = {};
  u.seasonDeepest = 0;
  u.season = s.id;
  touch(u);
  return reward.gold ? `New season! Last season's ${RANKS[tier][1]} reward: ${reward.gold} gold, ${reward.gems} gems.` : null;
}

function counter(u, scope) {
  const id = scopeId(scope);
  if (!u.counters[scope] || u.counters[scope].id !== id) u.counters[scope] = { id };
  return u.counters[scope];
}
function count(u, stat, n = 1) {
  for (const scope of ["daily", "weekly", "season"]) {
    const c = counter(u, scope);
    c[stat] = (c[stat] || 0) + n;
  }
  touch(u);
}
function addXP(u, n) {
  u.xp += n;
  while (u.xp >= u.level * 100) {
    u.xp -= u.level * 100;
    u.level++;
    u.gems++;
  }
}
function clubPoints(u, n) {
  const c = db.clubs[u.club];
  if (!c) return;
  if (c.season !== season().id) Object.assign(c, { season: season().id, points: 0 });
  c.points += n;
  touchClub(c);
}

/* ---------------- board ---------------- */
function neighbors(i, w, h) {
  const x = i % w, y = (i - x) / w, out = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if ((dx || dy) && nx >= 0 && nx < w && ny >= 0 && ny < h) out.push(ny * w + nx);
    }
  return out;
}

function layMines(w, h, m, start) {
  const safe = new Set([start, ...neighbors(start, w, h)]);
  let pool = [...Array(w * h).keys()].filter((i) => !safe.has(i));
  if (pool.length < m) pool = [...Array(w * h).keys()].filter((i) => i !== start);
  const mine = new Uint8Array(w * h);
  for (let k = 0; k < m; k++) {
    const j = k + crypto.randomInt(pool.length - k);
    [pool[k], pool[j]] = [pool[j], pool[k]];
    mine[pool[k]] = 1;
  }
  const num = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) num[i] = neighbors(i, w, h).reduce((s, n) => s + mine[n], 0);
  return { mine, num };
}

// Can it be cleared by logic alone? (single-square and subset rules)
function solvable(b, w, h, start) {
  const open = new Uint8Array(w * h), flag = new Uint8Array(w * h);
  let left = w * h - b.mine.reduce((a, v) => a + v, 0);
  const reveal = (i) => {
    const stack = [i];
    while (stack.length) {
      const c = stack.pop();
      if (open[c] || b.mine[c]) continue;
      open[c] = 1;
      left--;
      if (!b.num[c]) stack.push(...neighbors(c, w, h));
    }
  };
  reveal(start);
  while (left > 0) {
    let progress = false;
    const rules = [];
    for (let i = 0; i < w * h; i++) {
      if (!open[i] || !b.num[i]) continue;
      let need = b.num[i];
      const unk = [];
      for (const n of neighbors(i, w, h)) {
        if (flag[n]) need--;
        else if (!open[n]) unk.push(n);
      }
      if (!unk.length) continue;
      if (need === 0) { unk.forEach(reveal); progress = true; }
      else if (need === unk.length) { unk.forEach((n) => (flag[n] = 1)); progress = true; }
      else rules.push({ need, unk, set: new Set(unk) });
    }
    if (progress) continue;
    const byCell = new Map();
    for (const r of rules) for (const c of r.unk) (byCell.get(c) || byCell.set(c, []).get(c)).push(r);
    for (const a of rules) {
      for (const big of byCell.get(a.unk[0]) || []) {
        if (big.unk.length <= a.unk.length || !a.unk.every((c) => big.set.has(c))) continue;
        const rest = big.unk.filter((c) => !a.set.has(c));
        const need = big.need - a.need;
        if (need === 0) { rest.forEach(reveal); progress = true; }
        else if (need === rest.length) { rest.forEach((n) => (flag[n] = 1)); progress = true; }
      }
      if (progress) break;
    }
    if (!progress) return false;
  }
  return true;
}

// Retry until a no-guess board turns up, within a time budget.
function generate(w, h, m, start) {
  const until = Date.now() + 250;
  let b;
  do {
    b = layMines(w, h, m, start);
    if (solvable(b, w, h, start)) return { ...b, noGuess: true };
  } while (Date.now() < until);
  return { ...b, noGuess: false };
}

function threeBV(b, w, h) {
  const seen = new Uint8Array(w * h);
  let score = 0;
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || b.mine[i] || b.num[i]) continue;
    score++;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const c = stack.pop();
      if (b.num[c]) continue;
      for (const n of neighbors(c, w, h)) if (!seen[n]) { seen[n] = 1; stack.push(n); }
    }
  }
  for (let i = 0; i < w * h; i++) if (!seen[i] && !b.mine[i]) score++;
  return score;
}

const MODES = {
  beginner: { w: 9, h: 9, m: 10, gold: 10, xp: 15, iron: 1 },
  intermediate: { w: 16, h: 16, m: 40, gold: 35, xp: 50, iron: 2 },
  expert: { w: 30, h: 16, m: 99, gold: 100, xp: 150, iron: 4 },
};

const makeGame = (kind, mode, w, h, m) => ({
  kind, mode, w, h, m, board: null, open: new Set(), flags: new Set(),
  started: 0, ended: 0, status: "ready", assisted: false, boom: [],
});

function ensureBoard(g, start) {
  if (g.board) return;
  g.board = generate(g.w, g.h, g.m, start);
  g.started = Date.now();
  g.status = "playing";
}

// Opens squares; returns the mine hit, or -1.
function openCells(g, list) {
  let hit = -1;
  const stack = [...list];
  while (stack.length) {
    const i = stack.pop();
    if (g.open.has(i) || g.flags.has(i)) continue;
    if (g.board.mine[i]) { hit = i; continue; }
    g.open.add(i);
    if (!g.board.num[i]) stack.push(...neighbors(i, g.w, g.h));
  }
  return hit;
}
const cleared = (g) => g.open.size === g.w * g.h - g.m;

/* ---------------- sessions ---------------- */
const sockets = new Map(); // userId -> ws
const games = new Map(); // userId -> game
const runs = new Map(); // userId -> dungeon run
let queue = []; // {uid, mode}
const rooms = new Map(); // name -> {host, mode}
const duels = new Map(); // userId -> duel
const pairCount = new Map(); // "day:a:b" -> rated duels today
const chatLog = { global: [] };

const send = (uid, msg) => {
  const ws = sockets.get(uid);
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
};
const toast = (uid, text) => send(uid, { t: "toast", text });

function profile(u) {
  const s = season();
  const quests = QUESTS.map((q) => {
    const done = counter(u, q.scope)[q.stat] || 0;
    return { ...q, have: Math.min(done, q.goal), claimed: u.claimed[q.id] === scopeId(q.scope) };
  });
  const club = db.clubs[u.club];
  const { salt, hash, tokenHash, counters, claimed, ...pub } = u;
  return {
    t: "me",
    me: { ...pub, rank: rankName(u.elo), xpNeed: u.level * 100 },
    season: s,
    quests,
    craft: CRAFT,
    shop: Object.fromEntries(Object.entries(SHOP).filter(([, v]) => !v.season || v.season === s.key)),
    club: club && {
      name: club.name, tag: club.tag, owner: club.owner,
      points: club.season === s.id ? club.points : 0,
      members: club.members.map((id) => db.users[id]).filter(Boolean)
        .map((m) => ({ name: m.name, rank: rankName(m.elo), online: sockets.has(m.id) })),
    },
  };
}
const sendMe = (u) => send(u.id, profile(u));

function view(g, run) {
  const over = g.status === "won" || g.status === "lost";
  return {
    t: "game", kind: g.kind, mode: g.mode, w: g.w, h: g.h, m: g.m, status: g.status,
    cells: [...g.open].map((i) => [i, g.board.num[i]]),
    flags: [...g.flags], boom: g.boom,
    mines: over && g.board ? [...g.board.mine.keys()].filter((i) => g.board.mine[i]) : [],
    elapsed: g.started ? (g.ended || Date.now()) - g.started : 0,
    noGuess: g.board ? g.board.noGuess : true,
    run: run && { floor: run.floor, hearts: run.hearts, relics: run.relics, choices: run.choices, loot: run.loot },
  };
}
const sendGame = (uid) => {
  const g = games.get(uid);
  if (g) send(uid, view(g, g.kind === "dungeon" ? runs.get(uid) : null));
};

/* ---------------- dungeon (roguelike) ---------------- */
const RELICS = {
  heart: "Heart Container: +1 heart now",
  greed: "Greed Idol: +50% dungeon gold",
  scout: "Scout's Map: one free square opens on each floor",
  calm: "Calm Charm: 10% fewer mines",
  medic: "Field Medic: heal 1 heart every 3rd floor",
  satchel: "Satchel: +1 Radar Charm now",
};

function floorGame(run) {
  const f = run.floor;
  const w = Math.min(8 + f, 24), h = Math.min(8 + Math.floor(f * 0.6), 16);
  let m = Math.floor(w * h * Math.min(0.11 + f * 0.008, 0.21));
  if (run.relics.includes("calm")) m = Math.floor(m * 0.9);
  return makeGame("dungeon", "dungeon", w, h, m);
}

function safeHidden(g) {
  const list = [];
  for (let i = 0; i < g.w * g.h; i++) if (!g.board.mine[i] && !g.open.has(i) && !g.flags.has(i)) list.push(i);
  return list.length ? list[crypto.randomInt(list.length)] : -1;
}

function endRun(u, run) {
  runs.delete(u.id);
  u.deepest = Math.max(u.deepest, run.floor - 1);
  u.seasonDeepest = Math.max(u.seasonDeepest, run.floor - 1);
  touch(u);
  toast(u.id, `Run over. Floors cleared: ${run.floor - 1}, gold earned: ${run.loot}.`);
}

function floorCleared(u, run) {
  const gold = Math.round((10 + run.floor * 5) * (run.relics.includes("greed") ? 1.5 : 1) * (u.pickaxe ? 2 : 1));
  u.gold += gold;
  u.iron += 1;
  if (run.floor % 5 === 0) u.gems += 2;
  run.loot += gold;
  addXP(u, 10 + run.floor * 4);
  count(u, "floors");
  clubPoints(u, 1);
  u.deepest = Math.max(u.deepest, run.floor);
  u.seasonDeepest = Math.max(u.seasonDeepest, run.floor);
  if (run.relics.includes("medic") && run.floor % 3 === 0) run.hearts++;
  const pool = Object.keys(RELICS).filter((k) => k === "heart" || k === "satchel" || !run.relics.includes(k));
  run.choices = [];
  while (run.choices.length < 3 && pool.length) {
    const k = pool.splice(crypto.randomInt(pool.length), 1)[0];
    run.choices.push({ id: k, text: RELICS[k] });
  }
}

/* ---------------- moves ---------------- */
function finishSolo(u, g, won) {
  g.status = won ? "won" : "lost";
  g.ended = Date.now();
  u.played++;
  const mode = MODES[g.mode];
  if (won) {
    const time = (g.ended - g.started) / 1000;
    const bv = threeBV(g.board, g.w, g.h);
    u.won++;
    let text = `Solved in ${time.toFixed(2)}s, 3BV ${bv}, ${(bv / Math.max(time, 0.01)).toFixed(2)} 3BV/s`;
    if (mode) { // custom boards give no rewards or records
      const gold = mode.gold * (u.pickaxe ? 2 : 1);
      u.gold += gold;
      u.iron += mode.iron;
      addXP(u, mode.xp);
      count(u, "wins");
      if (g.mode !== "beginner") count(u, "hardWins");
      clubPoints(u, g.mode === "expert" ? 5 : g.mode === "intermediate" ? 2 : 1);
      text += `. +${gold} gold, +${mode.iron} iron, +${mode.xp} XP`;
      if (!g.assisted) {
        for (const key of ["best", "seasonBest"])
          if (!u[key][g.mode] || time < u[key][g.mode]) u[key][g.mode] = +time.toFixed(2);
      } else text += " (radar used: no record)";
    }
    toast(u.id, text);
  }
  touch(u);
}

function applyMove(u, g, type, i) {
  if (g.status === "won" || g.status === "lost") return;
  const duel = g.kind === "duel" ? duels.get(u.id) : null;
  if (duel && (duel.over || Date.now() < duel.startsAt)) return;
  const run = g.kind === "dungeon" ? runs.get(u.id) : null;
  if (run && run.choices.length) return;

  if (type === "flag") {
    if (g.open.has(i) || g.boom.includes(i)) return;
    g.flags.has(i) ? g.flags.delete(i) : g.flags.add(i);
    return sendGame(u.id);
  }
  let targets;
  if (type === "reveal") {
    if (g.flags.has(i) || g.open.has(i)) return;
    ensureBoard(g, i);
    targets = [i];
  } else {
    if (!g.board || !g.open.has(i)) return;
    const around = neighbors(i, g.w, g.h);
    if (around.filter((n) => g.flags.has(n) || g.boom.includes(n)).length !== g.board.num[i]) return;
    targets = around.filter((n) => !g.open.has(n) && !g.flags.has(n) && !g.boom.includes(n));
    if (!targets.length) return;
  }

  const before = g.open.size;
  const hit = openCells(g, targets);
  const opened = g.open.size - before;
  if (opened && g.mode !== "custom") count(u, "cells", opened);

  if (hit >= 0) {
    g.boom.push(hit);
    if (duel) return endDuel(duel, duel.players.find((p) => p !== u.id), `${u.name} hit a mine`);
    if (run) {
      if (u.shield > 0) { u.shield--; toast(u.id, "Shield Charm absorbed the blast."); }
      else run.hearts--;
      g.flags.add(hit);
      touch(u);
      if (run.hearts <= 0) { g.status = "lost"; endRun(u, run); }
      else if (cleared(g)) { g.status = "won"; floorCleared(u, run); }
      send(u.id, view(g, run));
      return sendMe(u);
    }
    finishSolo(u, g, false);
  } else if (cleared(g)) {
    if (duel) return endDuel(duel, u.id, `${u.name} cleared the board`);
    if (run) { g.status = "won"; g.ended = Date.now(); floorCleared(u, run); }
    else finishSolo(u, g, true);
  }
  if (duel) sendDuel(duel);
  sendGame(u.id);
  if (g.status !== "playing") sendMe(u);
}

/* ---------------- duels ---------------- */
function leaveLobby(uid) {
  queue = queue.filter((q) => q.uid !== uid);
  for (const [name, r] of rooms) if (r.host === uid) rooms.delete(name);
}

function startDuel(a, b, mode) {
  leaveLobby(a);
  leaveLobby(b);
  const { w, h, m } = MODES[mode];
  const start = Math.floor(h / 2) * w + Math.floor(w / 2);
  const board = generate(w, h, m, start);
  const startsAt = Date.now() + 3000;
  const duel = { players: [a, b], mode, startsAt, over: false, votes: new Set() };
  for (const uid of duel.players) {
    const g = makeGame("duel", mode, w, h, m);
    Object.assign(g, { board, started: startsAt, status: "playing" });
    openCells(g, [start]);
    games.set(uid, g);
    duels.set(uid, duel);
    runs.delete(uid);
    send(uid, { t: "countdown", ms: 3000 });
    sendGame(uid);
  }
  sendDuel(duel);
}

function sendDuel(duel, result) {
  const players = duel.players.map((id) => {
    const u = db.users[id], g = games.get(id), total = g.w * g.h - g.m;
    return { id, name: u.name, elo: u.elo, rank: rankName(u.elo), progress: duels.get(id) === duel ? Math.floor((g.open.size / total) * 100) : 0 };
  });
  duel.players.forEach((id) => {
    if (duels.get(id) === duel) send(id, { t: "duel", players, you: id, over: duel.over, votes: duel.votes.size, result });
  });
}

function endDuel(duel, winnerId, reason) {
  if (duel.over) return;
  duel.over = true;
  const w = db.users[winnerId], l = db.users[duel.players.find((p) => p !== winnerId)];
  const key = dayId() + ":" + [w.id, l.id].sort().join(":");
  const played = pairCount.get(key) || 0;
  pairCount.set(key, played + 1);
  const rated = played < 5; // limits win-trading between two accounts
  let delta = 0;
  if (rated) {
    delta = Math.max(1, Math.round(32 * (1 - 1 / (1 + 10 ** ((l.elo - w.elo) / 400)))));
    w.elo += delta;
    l.elo = Math.max(100, l.elo - delta);
    w.peak = Math.max(w.peak, w.elo);
    const mode = MODES[duel.mode];
    const gold = mode.gold * 2 * (w.pickaxe ? 2 : 1);
    w.gold += gold;
    w.iron += mode.iron;
    addXP(w, mode.xp);
    addXP(l, 10);
    count(w, "wins");
    count(w, "pvpWins");
    clubPoints(w, 5);
  }
  w.duelsWon++;
  l.duelsLost++;
  w.played++;
  l.played++;
  touch(w);
  touch(l);
  for (const id of duel.players) {
    if (duels.get(id) !== duel) continue;
    const g = games.get(id);
    g.status = id === winnerId ? "won" : "lost";
    g.ended = Date.now();
    sendGame(id);
    sendMe(db.users[id]);
  }
  sendDuel(duel, { winner: w.name, winnerId, reason, delta, rated });
}

function leaveDuel(uid) {
  const duel = duels.get(uid);
  if (!duel) return;
  const other = duel.players.find((p) => p !== uid);
  if (!duel.over) endDuel(duel, other, "Opponent left");
  duels.delete(uid);
  games.delete(uid);
  if (duels.get(other) === duel) toast(other, "Opponent left the room.");
}

/* ---------------- leaderboards ---------------- */
function leaderboard(type) {
  const sid = season().id;
  const users = Object.values(db.users);
  const cur = users.filter((u) => u.season === sid);
  const top = (list, val, asc) => list.filter((u) => val(u) !== undefined)
    .sort((a, b) => (asc ? val(a) - val(b) : val(b) - val(a))).slice(0, 25)
    .map((u) => ({ name: (db.clubs[u.club] ? `[${db.clubs[u.club].tag}] ` : "") + u.name, value: val(u) }));
  const [scope, mode] = type.split(":");
  if (scope === "rating") return top(cur.filter((u) => u.duelsWon + u.duelsLost > 0), (u) => u.elo);
  if (scope === "season" && MODES[mode]) return top(cur, (u) => u.seasonBest[mode], true);
  if (scope === "alltime" && MODES[mode]) return top(users, (u) => u.best[mode], true);
  if (scope === "dungeon") return top(cur.filter((u) => u.seasonDeepest > 0), (u) => u.seasonDeepest);
  if (scope === "clubs") return Object.values(db.clubs).map((c) => ({ name: `[${c.tag}] ${c.name} (${c.members.length})`, value: c.season === sid ? c.points : 0 }))
    .sort((a, b) => b.value - a.value).slice(0, 25);
  return [];
}

/* ---------------- messages ---------------- */
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v)) || lo));
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, "").trim().slice(0, n);

const handlers = {
  solo(u, msg) {
    if (duels.has(u.id)) leaveDuel(u.id);
    leaveLobby(u.id);
    let g;
    if (MODES[msg.mode]) {
      const { w, h, m } = MODES[msg.mode];
      g = makeGame("solo", msg.mode, w, h, m);
    } else {
      const w = int(msg.w, 5, 50), h = int(msg.h, 5, 40);
      g = makeGame("solo", "custom", w, h, int(msg.m, 1, w * h - 10));
    }
    games.set(u.id, g);
    sendGame(u.id);
  },
  dungeon(u, msg) {
    if (duels.has(u.id)) leaveDuel(u.id);
    leaveLobby(u.id);
    let run = runs.get(u.id);
    if (msg.restart && run) { endRun(u, run); run = null; }
    if (!run) {
      run = { floor: 1, hearts: 3, relics: [], choices: [], loot: 0 };
      run.game = floorGame(run);
      runs.set(u.id, run);
    }
    games.set(u.id, run.game);
    sendGame(u.id);
  },
  relic(u, msg) {
    const run = runs.get(u.id);
    if (!run || !run.choices.some((c) => c.id === msg.id)) return;
    if (msg.id === "heart") run.hearts++;
    else if (msg.id === "satchel") { u.radar++; touch(u); }
    else run.relics.push(msg.id);
    run.choices = [];
    run.floor++;
    const g = (run.game = floorGame(run));
    if (run.relics.includes("scout")) {
      const start = crypto.randomInt(g.w * g.h);
      ensureBoard(g, start);
      openCells(g, [start]);
    }
    games.set(u.id, g);
    sendGame(u.id);
    sendMe(u);
  },
  reveal: (u, msg) => move(u, "reveal", msg),
  flag: (u, msg) => move(u, "flag", msg),
  chord: (u, msg) => move(u, "chord", msg),
  radar(u) {
    const g = games.get(u.id);
    if (!g || g.kind === "duel" || g.status !== "playing" || u.radar < 1) return;
    const i = safeHidden(g);
    if (i < 0) return;
    u.radar--;
    g.assisted = true;
    touch(u);
    applyMove(u, g, "reveal", i);
    sendMe(u);
  },
  queue(u, msg) {
    if (!MODES[msg.mode]) return;
    leaveDuel(u.id);
    leaveLobby(u.id);
    const other = queue.find((q) => q.mode === msg.mode && sockets.has(q.uid));
    if (other) return startDuel(other.uid, u.id, msg.mode);
    queue.push({ uid: u.id, mode: msg.mode });
    send(u.id, { t: "waiting", text: `Searching for a ${msg.mode} opponent...` });
  },
  room(u, msg) {
    const name = clean(msg.name, 20).toLowerCase();
    if (!name || !MODES[msg.mode]) return;
    leaveDuel(u.id);
    leaveLobby(u.id);
    const r = rooms.get(name);
    if (r && sockets.has(r.host)) return startDuel(r.host, u.id, r.mode);
    rooms.set(name, { host: u.id, mode: msg.mode });
    send(u.id, { t: "waiting", text: `Waiting in room "${name}" for a friend...` });
  },
  leave(u) {
    leaveLobby(u.id);
    leaveDuel(u.id);
    send(u.id, { t: "left" });
  },
  rematch(u) {
    const duel = duels.get(u.id);
    if (!duel || !duel.over) return;
    duel.votes.add(u.id);
    if (duel.players.every((p) => duel.votes.has(p) && duels.get(p) === duel && sockets.has(p)))
      return startDuel(duel.players[0], duel.players[1], duel.mode);
    sendDuel(duel);
  },
  claim(u, msg) {
    const q = QUESTS.find((x) => x.id === msg.id);
    if (!q || u.claimed[q.id] === scopeId(q.scope) || (counter(u, q.scope)[q.stat] || 0) < q.goal) return;
    u.claimed[q.id] = scopeId(q.scope);
    for (const k of ["gold", "gems", "iron", "tokens"]) u[k] += q[k] || 0;
    touch(u);
    sendMe(u);
  },
  craft(u, msg) {
    if (!Object.hasOwn(CRAFT, msg.id)) return;
    const item = CRAFT[msg.id];
    if (item.once && u[msg.id]) return;
    if (!pay(u, item.cost)) return toast(u.id, "Not enough materials.");
    if (item.once) u[msg.id] = true;
    else u[msg.id]++;
    touch(u);
    sendMe(u);
  },
  buy(u, msg) {
    if (!Object.hasOwn(SHOP, msg.id)) return;
    const item = SHOP[msg.id], s = season();
    if (item.season && item.season !== s.key) return;
    const title = item.value === "season" ? `${s.name} ${s.id.slice(0, 4)} Champion` : item.value;
    const key = item.value === "season" ? msg.id + ":" + s.id : msg.id;
    if (!u.owned.includes(key)) {
      if (!pay(u, item.cost)) return toast(u.id, "You can't afford that yet.");
      u.owned.push(key);
    }
    if (item.type === "theme") u.theme = msg.id;
    else u.title = title;
    touch(u);
    sendMe(u);
  },
  classic(u) {
    u.theme = "classic";
    u.title = "";
    touch(u);
    sendMe(u);
  },
  clubs(u) {
    send(u.id, { t: "clubs", list: Object.values(db.clubs).map((c) => ({ id: c.id, name: c.name, tag: c.tag, size: c.members.length })).slice(0, 100) });
  },
  clubCreate(u, msg) {
    const name = clean(msg.name, 24), tag = clean(msg.tag, 4).toUpperCase();
    if (u.club) return toast(u.id, "Leave your club first.");
    if (name.length < 3 || !/^[A-Z0-9]{2,4}$/.test(tag)) return toast(u.id, "Name needs 3+ characters, tag 2-4 letters or digits.");
    if (Object.values(db.clubs).some((c) => c.tag === tag || c.name.toLowerCase() === name.toLowerCase()))
      return toast(u.id, "That name or tag is taken.");
    if (!pay(u, { gold: 500 })) return toast(u.id, "Founding a club costs 500 gold.");
    const c = { id: crypto.randomBytes(6).toString("hex"), name, tag, owner: u.id, members: [u.id], season: season().id, points: 0 };
    db.clubs[c.id] = c;
    u.club = c.id;
    touch(u);
    touchClub(c);
    sendMe(u);
  },
  clubJoin(u, msg) {
    const c = Object.hasOwn(db.clubs, msg.id) && db.clubs[msg.id];
    if (!c || u.club) return;
    if (c.members.length >= 50) return toast(u.id, "That club is full.");
    c.members.push(u.id);
    u.club = c.id;
    touch(u);
    touchClub(c);
    sendMe(u);
  },
  clubLeave(u) {
    const c = db.clubs[u.club];
    u.club = "";
    touch(u);
    if (c) {
      c.members = c.members.filter((id) => id !== u.id);
      if (c.owner === u.id) c.owner = c.members[0];
      if (!c.members.length) delete db.clubs[c.id];
      touchClub(c);
    }
    sendMe(u);
  },
  chat(u, msg) {
    const text = clean(msg.text, 200);
    const ch = msg.ch === "club" ? u.club : "global";
    if (!text || !ch || Date.now() - (u.lastChat || 0) < 1000) return;
    u.lastChat = Date.now();
    const line = { t: "chat", ch: msg.ch === "club" ? "club" : "global", from: u.name, title: u.title, text };
    if (ch === "global") {
      chatLog.global = [...chatLog.global.slice(-29), line];
      for (const id of sockets.keys()) send(id, line);
    } else db.clubs[ch]?.members.forEach((id) => send(id, line));
  },
  board(u, msg) {
    send(u.id, { t: "board", type: String(msg.type), rows: leaderboard(String(msg.type)) });
  },
};

function move(u, type, msg) {
  const g = games.get(u.id);
  if (g && Number.isInteger(msg.i) && msg.i >= 0 && msg.i < g.w * g.h) applyMove(u, g, type, msg.i);
}

/* ---------------- auth and server ---------------- */
const attempts = new Map(); // ip -> {n, reset}
function limited(ip) {
  const now = Date.now();
  let a = attempts.get(ip);
  if (!a || a.reset < now) attempts.set(ip, (a = { n: 0, reset: now + 600000 }));
  return ++a.n > 30;
}

function authenticate(ws, msg, ip) {
  let u, token = String(msg.token || "");
  if (msg.t === "resume") {
    const [id, secret] = token.split(".");
    u = Object.hasOwn(db.users, id) ? db.users[id] : null;
    if (!u || !secret || u.tokenHash !== sha(secret)) return ws.send(JSON.stringify({ t: "logout" }));
  } else {
    if (limited(ip)) return ws.send(JSON.stringify({ t: "toast", text: "Too many attempts. Wait a few minutes." }));
    const name = clean(msg.name, 16), pass = String(msg.pass || "").slice(0, 100);
    const fail = (text) => ws.send(JSON.stringify({ t: "toast", text }));
    u = Object.values(db.users).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (msg.t === "register") {
      if (!/^[A-Za-z0-9_ -]{3,16}$/.test(name)) return fail("Name: 3-16 letters, digits, spaces, _ or -.");
      if (pass.length < 6) return fail("Password needs at least 6 characters.");
      if (u) return fail("That name is taken.");
      u = newUser(name, pass);
      db.users[u.id] = u;
    } else if (!u || !crypto.timingSafeEqual(Buffer.from(u.hash, "hex"), Buffer.from(hashPass(pass, u.salt), "hex"))) {
      return fail("Wrong name or password.");
    }
    const secret = crypto.randomBytes(24).toString("hex");
    u.tokenHash = sha(secret);
    token = `${u.id}.${secret}`;
    touch(u);
  }
  const old = sockets.get(u.id);
  if (old && old !== ws) { old.uid = null; old.close(4000, "Logged in elsewhere"); }
  ws.uid = u.id;
  sockets.set(u.id, ws);
  const notice = refresh(u);
  send(u.id, { t: "auth", token });
  sendMe(u);
  if (notice) toast(u.id, notice);
  chatLog.global.forEach((line) => send(u.id, line));
  sendGame(u.id);
  if (duels.has(u.id)) sendDuel(duels.get(u.id));
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") return res.end("ok");
  if (req.url !== "/" && !req.url.startsWith("/?") && req.url !== "/index.html") {
    res.writeHead(404);
    return res.end("Not found");
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(path.join(__dirname, "index.html")).pipe(res);
});

const wss = new WebSocketServer({ server, maxPayload: 2048, perMessageDeflate: { threshold: 1024 } });
wss.on("connection", (ws, req) => {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").pop().trim();
  let tokens = 40, last = Date.now();
  ws.alive = true;
  ws.on("pong", () => (ws.alive = true));
  ws.on("error", () => {});
  ws.on("message", (raw) => {
    const now = Date.now();
    tokens = Math.min(40, tokens + (now - last) / 50);
    last = now;
    if (--tokens < 0) return;
    try {
      const msg = JSON.parse(raw);
      if (["register", "login", "resume"].includes(msg.t)) return authenticate(ws, msg, ip);
      const u = ws.uid && db.users[ws.uid];
      if (!u || !Object.hasOwn(handlers, msg.t)) return;
      const notice = refresh(u);
      if (notice) { toast(u.id, notice); sendMe(u); }
      handlers[msg.t](u, msg);
    } catch (e) {
      console.error(e);
    }
  });
  ws.on("close", () => {
    const uid = ws.uid;
    if (!uid || sockets.get(uid) !== ws) return;
    sockets.delete(uid);
    leaveLobby(uid);
    setTimeout(() => { if (!sockets.has(uid)) leaveDuel(uid); }, 15000); // reconnect grace
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) ws.terminate();
    else { ws.alive = false; ws.ping(); }
  }
}, 30000);
setInterval(flush, 15000); // stays inside Upstash's free command limit

for (const sig of ["SIGTERM", "SIGINT"])
  process.on(sig, async () => {
    while (saving) await new Promise((r) => setTimeout(r, 100));
    await flush();
    process.exit(0);
  });

// If the database can't be read, stop rather than start empty and overwrite it.
loadDB().then(() => {
  server.listen(PORT, () => console.log(`Minesweeper on http://localhost:${PORT} (${REDIS_URL ? "Upstash" : "local file"} storage)`));
}).catch((e) => {
  console.error("Could not load the database:", e.message);
  process.exit(1);
});
