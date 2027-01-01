"use strict";
// BVForge server
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const Difficulty = require("./client/difficulty");
const ZiNi = require("./client/zini");
const Words = require("./lib/words");
const Video = require("./lib/video");
const { analyze } = require("./lib/analysis");
const Puzzles = require("./lib/puzzles");
const Tools = require("./lib/tools");
const Events = require("./lib/events");
const { THEMES, NUM_STYLES, RETIRED, themeVars } = require("./themes");
const ECON = require("./lib/economy");
const Runs = require("./lib/runs");

const PORT = process.env.PORT || 3000;
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const ADMIN_USERS = new Set(
  String(process.env.ADMIN_USERS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
const ADMIN_SECRET = String(process.env.ADMIN_SECRET || "");
const IP_HASH_SECRET = String(process.env.IP_HASH_SECRET || "");
const ON_RENDER = process.env.RENDER === "true";
const TRUST_PROXY = process.env.TRUST_PROXY === "true" || (ON_RENDER && process.env.TRUST_PROXY !== "false");
// How many reverse proxies sit in front of the server. 0 keeps the old behaviour (first X-Forwarded-For entry).
const TRUST_PROXY_HOPS = Math.max(0, Math.floor(Number(process.env.TRUST_PROXY_HOPS) || (ON_RENDER ? 1 : 0)));
const MAX_CONNECTIONS_PER_IP = 8;
const REG_MAX_ACCOUNTS = Number(process.env.REG_MAX_ACCOUNTS) || 3;
const REG_WINDOW_MS = (Number(process.env.REG_WINDOW_DAYS) || 30) * 86400000;
let regsDirty = false;
function pruneRegs() {
  const since = Date.now() - REG_WINDOW_MS;
  for (const [k, list] of Object.entries(db.regs)) { db.regs[k] = list.filter((t) => t > since); if (!db.regs[k].length) delete db.regs[k]; }
}

/* ---------------- storage ---------------- */
const db = { users: {}, clubs: {}, modLog: [], regs: {}, games: {}, puzzles: {}, tools: {}, market: {}, updates: [], blockedWords: [], nextGameId: 1, nextPublicUserId: 1 };
const dirty = { users: new Set(), clubs: new Set(), games: new Set(), puzzles: new Set(), tools: new Set(), market: new Set() };
// small lists saved whole, each under its own Redis key
const LISTS = { updates: "bvforge:updates", blockedWords: "bvforge:blocked_words" }, dirtyLists = new Set();
const touchList = (k) => { dirtyLists.add(k); scheduleFlush(); };
let flushTimer = null, modDirty = false;
const touch = (u) => { dirty.users.add(u.id); scheduleFlush(); };
const touchTool = (t) => { dirty.tools.add(t.id); scheduleFlush(); };
const touchMarket = () => { dirty.market.add("state"); scheduleFlush(); };
const touchPuzzle = (p) => { dirty.puzzles.add(p.id); scheduleFlush(); };
const touchClub = (c) => { dirty.clubs.add(c.id); scheduleFlush(); };

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 4000);
}

async function redis(cmd) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.status);
  return json.result;
}

// Upstash accepts a list of commands in one HTTP request. One round trip beats one per key.
async function redisPipe(cmds) {
  if (!cmds.length) return [];
  if (cmds.length === 1) return [await redis(cmds[0])];
  const res = await fetch(REDIS_URL.replace(/\/+$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.status);
  if (!Array.isArray(json)) throw new Error("Unexpected pipeline reply");
  return json.map((x) => { if (x.error) throw new Error(x.error); return x.result; });
}

// Redis key for each table. The live database already holds an older value under a plain name, in another
// format, so the tool tables use names of their own. Never write to or delete the old one.
const TABLE_KEYS = { tools: "ms:tool_items", market: "ms:tool_market" };
const tableKey = (table) => TABLE_KEYS[table] || "ms:" + table;

async function loadDB() {
  if (REDIS_URL) {
    if (!/^https:\/\/\S+$/.test(REDIS_URL) || !REDIS_TOKEN)
      throw new Error("UPSTASH_REDIS_REST_URL must start with https:// and UPSTASH_REDIS_REST_TOKEN must be set");
    for (const table of ["users", "clubs", "puzzles", "tools", "market"]) {
      const flat = (await redis(["HGETALL", tableKey(table)])) || [];
      for (let i = 0; i < flat.length; i += 2) db[table][flat[i]] = JSON.parse(flat[i + 1]);
    }
    db.modLog = JSON.parse((await redis(["GET", "ms:modlog"])) || "[]");
    db.regs = JSON.parse((await redis(["GET", "ms:regs"])) || "{}");
    for (const [k, key] of Object.entries(LISTS)) db[k] = JSON.parse((await redis(["GET", key])) || "[]");
  } else if (fs.existsSync(DATA_FILE)) {
    Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, "utf8")));
  }
  if (!Array.isArray(db.modLog)) db.modLog = [];
  for (const k of Object.keys(LISTS)) if (!Array.isArray(db[k])) db[k] = [];
  hideWords = Words.makeFilter(db.blockedWords);
  // updates used to have four kinds. A post called "Rules" moves to the rules page, everything else is news
  for (const p of db.updates) {
    const type = p.type === "rules" || (!db.updates.some((x) => x.type === "rules") && /^[^\p{L}]*(?:the )?rules[^\p{L}]*$/iu.test(p.title)) ? "rules" : "news";
    if (type !== p.type) { p.type = type; touchList("updates"); }
  }
  db.regs ||= {}; db.games ||= {}; db.puzzles ||= {}; db.tools ||= {}; db.market ||= {};
  Object.values(db.users).forEach(migrate);
  const fresh = Room.freshStart();
  if (fresh) { scheduleFlush(); console.log(`[tools] fresh start: ${fresh.removed} tools set aside, ${fresh.kept} trowels kept`); }
  const owners = Object.values(db.users).filter(grantOwner).length;
  if (owners) scheduleFlush();
  console.log(`[owner] granted now: ${owners}, holding it: ${Object.values(db.users).filter((u) => u.isOwner && u.isAdmin).length}`);
  // a restart ends games in progress, so an event board that was being played can be started again
  for (const u of Object.values(db.users)) for (const [n, r] of Object.entries(u.event?.boards || {})) if (r.status === "playing") delete u.event.boards[n];
  settleEvents();
}

let saving = false, flushFailures = 0;
const pendingReplays = new Map(); // public replays whose Redis write failed; retried on every flush
const redact = (text) => (REDIS_TOKEN ? String(text).split(REDIS_TOKEN).join("***") : String(text));
const pendingWrites = () => dirty.users.size + dirty.clubs.size + dirty.games.size + dirty.puzzles.size + dirty.tools.size + dirty.market.size + pendingReplays.size + (modDirty ? 1 : 0) + (regsDirty ? 1 : 0) + dirtyLists.size;
async function flush() {
  if (saving || !pendingWrites()) return;
  saving = true;
  const batch = { users: [...dirty.users], clubs: [...dirty.clubs], games: [...dirty.games], puzzles: [...dirty.puzzles], tools: [...dirty.tools], market: [...dirty.market] };
  dirty.users.clear(); dirty.clubs.clear(); dirty.games.clear(); dirty.puzzles.clear(); dirty.tools.clear(); dirty.market.clear();
  const saveLog = modDirty;
  modDirty = false;
  const saveRegs = regsDirty, saveLists = [...dirtyLists];
  dirtyLists.clear();
  regsDirty = false;
  try {
    if (REDIS_URL) {
      const cmds = [];
      for (const table of ["users", "clubs", "games", "puzzles", "tools", "market"]) {
        const set = [], del = [];
        for (const id of batch[table]) {
          if (db[table][id]) set.push(id, JSON.stringify(db[table][id]));
          else del.push(id);
        }
        if (set.length) cmds.push(["HSET", tableKey(table), ...set]);
        if (del.length) cmds.push(["HDEL", tableKey(table), ...del]);
      }
      if (saveLog) cmds.push(["SET", "ms:modlog", JSON.stringify(db.modLog)]);
      for (const k of saveLists) cmds.push(["SET", LISTS[k], JSON.stringify(db[k])]);
      if (saveRegs) { pruneRegs(); cmds.push(["SET", "ms:regs", JSON.stringify(db.regs)]); }
      const replays = [...pendingReplays];
      for (const [id, record] of replays) {
        cmds.push(["HSET", "ms:games", id, JSON.stringify(record)]);
        cmds.push(["ZADD", "ms:game_index", String(record.created), id]);
      }
      await redisPipe(cmds);
      for (const [id] of replays) pendingReplays.delete(id);
    } else {
      fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify(db));
      fs.renameSync(DATA_FILE + ".tmp", DATA_FILE);
    }
    flushFailures = 0;
  } catch (e) {
    // Nothing is dropped: everything in this batch goes back on the queue and is retried with a growing delay.
    flushFailures++;
    for (const t of ["users", "clubs", "games", "puzzles", "tools", "market"]) batch[t].forEach((id) => dirty[t].add(id));
    modDirty ||= saveLog;
    regsDirty ||= saveRegs; saveLists.forEach((k) => dirtyLists.add(k));
    console.error(`save failed (${flushFailures} in a row, ${pendingWrites()} records waiting), will retry:`, redact(e.message));
    if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flush(); }, Math.min(30000, 2000 * 2 ** Math.min(flushFailures, 4)));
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
const weekId = () => "w" + Math.floor((Date.now() / 86400000 + 3) / 7);

const RANKS = [[0, "Bronze"], [1100, "Silver"], [1250, "Gold"], [1400, "Platinum"], [1600, "Diamond"], [1800, "Master"], [2000, "Grandmaster"]];
const rankIndex = (r) => RANKS.reduce((a, [min], i) => (r >= min ? i : a), 0);
const rankName = (r) => RANKS[rankIndex(r)][1];

const QUESTS = [
  { id: "d_win", scope: "daily", text: "Win 3 games", stat: "wins", goal: 3, gold: 3, iron: 1 },
  { id: "d_cells", scope: "daily", text: "Open 500 squares", stat: "cells", goal: 500, gold: 2, iron: 1 },
  { id: "d_floor", scope: "daily", text: "Clear 3 dungeon floors", stat: "floors", goal: 3, gold: 4 },
  { id: "w_int", scope: "weekly", text: "Win 10 Intermediate or Expert games", stat: "hardWins", goal: 10, gold: 18, gems: 1 },
  { id: "w_pvp", scope: "weekly", text: "Win 5 duels", stat: "pvpWins", goal: 5, gold: 15, gems: 1 },
  { id: "c_clean", scope: "weekly", text: "Challenge: win 3 boards without placing a flag", stat: "noFlagWins", goal: 3 },
  { id: "c_fast", scope: "weekly", text: "Challenge: win 5 Beginner boards under 15 seconds", stat: "fastBeginner", goal: 5 },
  { id: "c_expert", scope: "weekly", text: "Challenge: win 2 Expert boards", stat: "expertWins", goal: 2 },
  { id: "s_win", scope: "season", text: "Season: win 50 games", stat: "wins", goal: 50, tokens: 100 },
  { id: "s_floor", scope: "season", text: "Season: clear 40 dungeon floors", stat: "floors", goal: 40, tokens: 120 },
  { id: "s_cells", scope: "season", text: "Season: open 15,000 squares", stat: "cells", goal: 15000, tokens: 100 },
  { id: "s_duel", scope: "season", text: "Season: win 25 duels", stat: "pvpWins", goal: 25, tokens: 150 },
];
for (const q of QUESTS) { for (const k of ["gold", "gems", "iron", "tokens"]) delete q[k]; Object.assign(q, ECON.quests[q.id]); }
const scopeId = (scope) => (scope === "daily" ? dayId() : scope === "weekly" ? weekId() : season().id);

const TEXT_FONTS = {
  default:    { name: "Standard", desc: "Default UI font" },
  serif:      { name: "Editorial Serif", desc: "Georgia classic serif" },
  mono:       { name: "Typewriter", desc: "Courier monospace" },
  slab:       { name: "Slab Display", desc: "Bold slab / Rockwell style" },
  condensed:  { name: "Condensed Pro", desc: "Tall narrow headline style" },
  smallcaps:  { name: "Small Caps", desc: "Refined engraved small caps" },
  neon:       { name: "Neon Glow", desc: "Blue highlight for admins" },
  gothic:     { name: "Gothic Crest", desc: "Sharp blackletter-inspired" },
  script:     { name: "Royal Script", desc: "Italicized prestige cursive" },
};

const AVATARS = [
  "shield", "compass", "radar", "flag", "rook", "star", "diamond", "anchor",
  "mountain", "wave", "target", "terminal", "monogram_a", "monogram_b", "monogram_c", "monogram_d"
];
const COUNTRIES = [
  "", "AD","AE","AF","AG","AI","AL","AM","AO","AR","AT","AU","AW","AZ",
  "BA","BB","BD","BE","BF","BG","BH","BI","BJ","BN","BO","BR","BS","BT","BW","BY","BZ",
  "CA","CD","CF","CG","CH","CI","CL","CM","CN","CO","CR","CU","CV","CY","CZ",
  "DE","DJ","DK","DM","DO","DZ",
  "EC","EE","EG","ER","ES","ET",
  "FI","FJ","FM","FR",
  "GA","GB","GD","GE","GH","GM","GN","GQ","GR","GT","GW","GY",
  "HN","HR","HT","HU",
  "ID","IE","IL","IN","IQ","IR","IS","IT",
  "JM","JO","JP",
  "KE","KG","KH","KI","KM","KN","KP","KR","KW","KZ",
  "LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY",
  "MA","MC","MD","ME","MG","MH","MK","ML","MM","MN","MR","MT","MU","MV","MW","MX","MY","MZ",
  "NA","NE","NG","NI","NL","NO","NP","NR","NZ",
  "OM",
  "PA","PE","PG","PH","PK","PL","PT","PW","PY",
  "QA",
  "RO","RS","RU","RW",
  "SA","SB","SC","SD","SE","SG","SI","SK","SL","SM","SN","SO","SR","SS","ST","SV","SY","SZ",
  "TD","TG","TH","TJ","TL","TM","TN","TO","TR","TT","TV","TW","TZ",
  "UA","UG","US","UY","UZ",
  "VA","VC","VE","VN","VU",
  "WS",
  "YE",
  "ZA","ZM","ZW"
];

const SHOP = {};
for (const [id, t] of Object.entries(THEMES))
  if (t.cost) SHOP[id] = { name: t.name + " theme", type: "theme", cost: { ...t.cost }, season: t.season, vars: themeVars(id) };

for (const [id, value, cost] of [
  ["t_sweeper",    "Sweeper",         { gold: 150 }],
  ["t_boom",       "Boom Magnet",     { gold: 100 }],
  ["t_nomad",      "Mine Walker",     { gems: 8 }],
  ["t_lucky",      "Lucky One",       { gold: 1000 }],
  ["t_purist",     "Logic Purist",    { gold: 1200 }],
  ["t_surgeon",    "Mine Surgeon",    { gems: 15 }],
  ["t_ironwill",   "Iron Will",       { gems: 20 }],
  ["t_wizard",     "Number Wizard",   { gems: 25 }],
  ["t_demon",      "Speed Demon",     { gems: 35 }],
  ["t_architect",  "Grand Architect", { gems: 50 }],
  ["t_abyss",      "Abyss Lord",      { gems: 75 }],
  ["t_apex",       "Apex Sweeper",    { gems: 100 }],
  ["t_legend",     "Living Legend",   { gems: 150 }],
]) SHOP[id] = { name: `Title "${value}"`, type: "title", value, cost };
SHOP.t_season = { name: "Seasonal title", type: "title", value: "season", cost: { tokens: 200 } };

// Economy tuning: premium cosmetics and progression should take sustained play.
for (const item of Object.values(SHOP)) {
  for (const [currency, amount] of Object.entries(item.cost || {}))
    item.cost[currency] = Math.ceil(amount * (ECON.priceMultipliers[currency] || 1));
}

const GEAR = {
  pickaxe: { name: "Pickaxe", icon: "pick", text: "+5% gold per level" },
  gloves:  { name: "Gloves", icon: "gloves", text: "+1 bonus iron on every win per level" },
  amulet:  { name: "Amulet", icon: "amulet", text: "+10% XP per level" },
  helmet:  { name: "Helmet", icon: "helmet", text: "Dungeon: +1 starting heart at levels 1, 3 and 5" },
  lantern: { name: "Lantern", icon: "lantern", text: "Dungeon: 20% chance per level of a free opening on a floor" },
  vest:    { name: "Blast Vest", icon: "vest", text: "Dungeon: 6% chance per level to shrug off a mine" },
};
const GEAR_MAX = 5;
const gearCost = ECON.gearCost;
// Gold rewards are deliberately slower; gear still improves earnings, but cannot snowball quickly.
const goldFor = (u, n) => Math.max(1, Math.floor(n * 0.12 * (1 + 0.05 * u.gear.pickaxe)));
const chance = (p) => crypto.randomInt(100) < p;
const gearScore = (u) => Object.values(u.gear).reduce((a, b) => a + b, 0);

const ACH = [];
const ach = (id, name, text, val, goal, gems, reward = null) =>
  ACH.push({ id, name, text, val, goal, gems, reward });

ach("win1",     "First Steps",    "Win 1 game",             (u) => u.won, 1, 1);
ach("win25",    "Getting Good",   "Win 25 games",           (u) => u.won, 25, 3, { type: "theme", id: "handheld", label: "Pocket LCD theme" });
ach("win100",   "Century",        "Win 100 games",          (u) => u.won, 100, 8);
ach("win500",   "Veteran",        "Win 500 games",          (u) => u.won, 500, 20,       { type: "textFont", id: "slab", label: "Slab Display name font" });
ach("win2000",  "Unstoppable",    "Win 2000 games",         (u) => u.won, 2000, 60,      { type: "textFont", id: "smallcaps", label: "Small Caps name font" });
ach("duel1",    "First Blood",    "Win 1 duel",             (u) => u.duelsWon, 1, 2);
ach("duel10",   "Duelist",        "Win 10 duels",           (u) => u.duelsWon, 10, 5, { type: "theme", id: "hotdog", label: "Hot Dog Stand theme" });
ach("duel50",   "Gladiator",      "Win 50 duels",           (u) => u.duelsWon, 50, 15);
ach("duel250",  "Arena King",     "Win 250 duels",          (u) => u.duelsWon, 250, 50);
ach("streak3",  "Warm Up",        "Win 3 in a row",         (u) => u.bestStreak, 3, 2);
ach("streak10", "On Fire",        "Win 10 in a row",        (u) => u.bestStreak, 10, 8, { type: "theme", id: "ink", label: "Newsprint theme" });
ach("streak25", "Untouchable",    "Win 25 in a row",        (u) => u.bestStreak, 25, 25);
ach("floor5",   "Delver",         "Clear dungeon floor 5",  (u) => u.deepest, 5, 3);
ach("floor10",  "Spelunker",      "Clear dungeon floor 10", (u) => u.deepest, 10, 8, { type: "theme", id: "blueprint", label: "Blueprint theme" });
ach("floor20",  "Abyss Walker",   "Clear dungeon floor 20", (u) => u.deepest, 20, 25);
ach("floor30",  "Core Breaker",   "Clear dungeon floor 30", (u) => u.deepest, 30, 60,    { type: "textFont", id: "condensed", label: "Condensed Pro name font" });
ach("cells1000",   "Digger",      "Open 1,000 squares",     (u) => u.cellsTotal, 1000, 2);
ach("cells25000",  "Excavator",   "Open 25,000 squares",    (u) => u.cellsTotal, 25000, 10, { type: "textFont", id: "mono", label: "Typewriter name font" });
ach("cells250000", "Earth Mover", "Open 250,000 squares",   (u) => u.cellsTotal, 250000, 50);
ach("lvl10",    "Level 10",       "Reach level 10",         (u) => u.level, 10, 5,       { type: "textFont", id: "serif", label: "Editorial Serif name font" });
ach("lvl25",    "Level 25",       "Reach level 25",         (u) => u.level, 25, 15, { type: "theme", id: "amber", label: "Amber Monitor theme" });
ach("lvl50",    "Level 50",       "Reach level 50",         (u) => u.level, 50, 40);
ach("speed1",   "Quick Fingers",  "Win a board at 1 3BV/s", (u) => u.bestBvs, 1, 3);
ach("speed3",   "Lightning",      "Win a board at 3 3BV/s", (u) => u.bestBvs, 3, 20);
ach("gear10",   "Well Equipped",  "Own 10 gear levels",     gearScore, 10, 8);
ach("gear30",   "Fully Loaded",   "Max out all gear",       gearScore, 30, 50);
ach("login7",   "Regular",        "Claim 7 days in a row",  (u) => u.loginStreak, 7, 5);

const TROPHIES = [
  { id: "tr_beg_15",   tier: "bronze",   name: "Sub-15 Beginner",      desc: "Clear Beginner in under 15s",       check: (u) => u.best.beginner && u.best.beginner < 15 },
  { id: "tr_beg_8",    tier: "gold",     name: "Sub-8 Beginner",       desc: "Clear Beginner in under 8s",        check: (u) => u.best.beginner && u.best.beginner < 8 },
  { id: "tr_int_60",   tier: "bronze",   name: "Sub-60 Intermediate",  desc: "Clear Intermediate in under 60s",   check: (u) => u.best.intermediate && u.best.intermediate < 60 },
  { id: "tr_int_35",   tier: "silver",   name: "Sub-35 Intermediate",  desc: "Clear Intermediate in under 35s",   check: (u) => u.best.intermediate && u.best.intermediate < 35 },
  { id: "tr_exp_180",  tier: "silver",   name: "Sub-180 Expert",       desc: "Clear Expert in under 180s",        check: (u) => u.best.expert && u.best.expert < 180 },
  { id: "tr_exp_100",  tier: "platinum", name: "Sub-100 Expert",       desc: "Clear Expert in under 100s",        check: (u) => u.best.expert && u.best.expert < 100 },
  { id: "tr_bvs_2",    tier: "silver",   name: "2.0+ 3BV/s",           desc: "Win a board at 2.0 3BV/s or more",  check: (u) => u.bestBvs >= 2 },
  { id: "tr_bvs_4",    tier: "platinum", name: "4.0+ 3BV/s",           desc: "Win a board at 4.0 3BV/s or more",  check: (u) => u.bestBvs >= 4 },
  { id: "tr_str_10",   tier: "silver",   name: "10 Win Streak",        desc: "Reach a 10-game win streak",        check: (u) => u.bestStreak >= 10 },
  { id: "tr_str_25",   tier: "gold",     name: "25 Win Streak",        desc: "Reach a 25-game win streak",        check: (u) => u.bestStreak >= 25 },
  { id: "tr_fl_15",    tier: "gold",     name: "Deep Delver",          desc: "Clear Dungeon floor 15",            check: (u) => u.deepest >= 15 },
  { id: "tr_duel_25",  tier: "gold",     name: "Duel Veteran",         desc: "Win 25 duels",                      check: (u) => u.duelsWon >= 25 },
  { id: "tr_elo_1600", tier: "platinum", name: "Diamond Mind",         desc: "Reach 1600 duel rating",            check: (u) => u.peak >= 1600 },
  { id: "tr_games_10", tier: "bronze", name: "Getting Started", desc: "Play 10 games", check: (u) => u.played >= 10 },
  { id: "tr_games_50", tier: "silver", name: "Regular", desc: "Play 50 games", check: (u) => u.played >= 50 },
  { id: "tr_games_100", tier: "gold", name: "Part of the Furniture", desc: "Play 100 games", check: (u) => u.played >= 100 },
  { id: "tr_wins_10", tier: "bronze", name: "First Collection", desc: "Win 10 games", check: (u) => u.won >= 10 },
  { id: "tr_wins_50", tier: "silver", name: "On a Roll", desc: "Win 50 games", check: (u) => u.won >= 50 },
  { id: "tr_wins_100", tier: "gold", name: "Century Club", desc: "Win 100 games", check: (u) => u.won >= 100 },
  { id: "tr_cells_1000", tier: "bronze", name: "Clearing Space", desc: "Open 1,000 safe squares", check: (u) => u.cellsTotal >= 1000 },
  { id: "tr_cells_10000", tier: "silver", name: "Square by Square", desc: "Open 10,000 safe squares", check: (u) => u.cellsTotal >= 10000 },
  { id: "tr_cells_50000", tier: "platinum", name: "Board Veteran", desc: "Open 50,000 safe squares", check: (u) => u.cellsTotal >= 50000 },
  { id: "tr_streak_5", tier: "bronze", name: "Hot Hand", desc: "Reach a 5-game win streak", check: (u) => u.bestStreak >= 5 },
  { id: "tr_floor_5", tier: "silver", name: "Going Deeper", desc: "Reach dungeon floor 5", check: (u) => u.deepest >= 5 },
  { id: "tr_beg_30", tier: "bronze", name: "Warm-up", desc: "Clear Beginner under 30 seconds", check: u => u.best.beginner > 0 && u.best.beginner < 30 },
  { id: "tr_beg_20", tier: "silver", name: "Quick Study", desc: "Clear Beginner under 20 seconds", check: u => u.best.beginner > 0 && u.best.beginner < 20 },
  { id: "tr_int_120", tier: "bronze", name: "Intermediate Initiate", desc: "Clear Intermediate under 120 seconds", check: u => u.best.intermediate > 0 && u.best.intermediate < 120 },
  { id: "tr_int_90", tier: "silver", name: "Steady Hands", desc: "Clear Intermediate under 90 seconds", check: u => u.best.intermediate > 0 && u.best.intermediate < 90 },
  { id: "tr_exp_300", tier: "bronze", name: "Expert Attempt", desc: "Clear Expert under 300 seconds", check: u => u.best.expert > 0 && u.best.expert < 300 },
  { id: "tr_exp_240", tier: "gold", name: "Expert Solver", desc: "Clear Expert under 240 seconds", check: u => u.best.expert > 0 && u.best.expert < 240 },
  { id: "tr_bvs_1", tier: "bronze", name: "Finding the Flow", desc: "Reach 1.0 3BV/s", check: u => u.bestBvs >= 1 },
  { id: "tr_bvs_3", tier: "gold", name: "Fast Fingers", desc: "Reach 3.0 3BV/s", check: u => u.bestBvs >= 3 },
  { id: "tr_bvs_5", tier: "platinum", name: "Velocity", desc: "Reach 5.0 3BV/s", check: u => u.bestBvs >= 5 },
  { id: "tr_games_250", tier: "gold", name: "Known Regular", desc: "Play 250 games", check: u => u.played >= 250 },
  { id: "tr_games_500", tier: "platinum", name: "Part of BVForge", desc: "Play 500 games", check: u => u.played >= 500 },
  { id: "tr_wins_250", tier: "platinum", name: "Win Collector", desc: "Win 250 games", check: u => u.won >= 250 },
  { id: "tr_wins_500", tier: "platinum", name: "Five Hundred Victories", desc: "Win 500 games", check: u => u.won >= 500 },
  { id: "tr_cells_100000", tier: "gold", name: "Square Specialist", desc: "Open 100,000 safe squares", check: u => u.cellsTotal >= 100000 },
  { id: "tr_cells_250000", tier: "platinum", name: "Tile Historian", desc: "Open 250,000 safe squares", check: u => u.cellsTotal >= 250000 },
  { id: "tr_streak_3", tier: "bronze", name: "Three in a Row", desc: "Reach a 3-game win streak", check: u => u.bestStreak >= 3 },
  { id: "tr_streak_50", tier: "platinum", name: "Unstoppable Run", desc: "Reach a 50-game win streak", check: u => u.bestStreak >= 50 },
  { id: "tr_floor_10", tier: "gold", name: "Dungeon Explorer", desc: "Reach dungeon floor 10", check: u => u.deepest >= 10 },
  { id: "tr_floor_25", tier: "platinum", name: "Dungeon Veteran", desc: "Reach dungeon floor 25", check: u => u.deepest >= 25 },
  { id: "tr_duel_5", tier: "bronze", name: "First Rival", desc: "Win 5 duels", check: u => u.duelsWon >= 5 },
  { id: "tr_duel_50", tier: "platinum", name: "Arena Champion", desc: "Win 50 duels", check: u => u.duelsWon >= 50 },
  { id: "tr_elo_1200", tier: "silver", name: "Climbing the Ladder", desc: "Reach 1200 duel rating", check: u => u.peak >= 1200 },
  { id: "tr_elo_1800", tier: "gold", name: "Mastermind", desc: "Reach 1800 duel rating", check: u => u.peak >= 1800 },
  { id: "tr_elo_2000", tier: "platinum", name: "Grandmaster", desc: "Reach 2000 duel rating", check: u => u.peak >= 2000 },
  { id: "tr_login_3", tier: "bronze", name: "Back Again", desc: "Keep a 3-day login streak", check: u => u.loginStreak >= 3 },
  { id: "tr_login_14", tier: "silver", name: "Two Weeks Running", desc: "Keep a 14-day login streak", check: u => u.loginStreak >= 14 },
  { id: "tr_login_30", tier: "gold", name: "BVForge Habit", desc: "Keep a 30-day login streak", check: u => u.loginStreak >= 30 },
  { id: "tr_gear_15", tier: "silver", name: "Well Prepared", desc: "Reach 15 gear score", check: u => gearScore(u) >= 15 },
  { id: "tr_gear_25", tier: "gold", name: "Fully Kitted", desc: "Reach 25 gear score", check: u => gearScore(u) >= 25 },
];

function checkTrophies(u) {
  let gained = [];
  for (const t of TROPHIES) {
    if (!u.trophies.includes(t.id) && t.check(u)) {
      u.trophies.push(t.id); gained.push(t.name); touch(u);
      toast(u.id, `Trophy Earned: ${t.name}`);
    }
  }
  return gained;
}

function unlockedCosmetics(u) {
  const out = { textFont: new Set(["default"]), theme: new Set(), numStyle: new Set(Object.keys(NUM_STYLES)) };
  for (const a of ACH) if (a.reward && u.ach.includes(a.id)) out[a.reward.type].add(a.reward.id);
  if (u.isAdmin) Object.keys(TEXT_FONTS).forEach((k) => out.textFont.add(k));
  if (Array.isArray(u.grantedFonts)) u.grantedFonts.forEach((k) => out.textFont.add(k));
  return out;
}
function ownsTheme(u, id) {
  const th = THEMES[id];
  if (u.isAdmin || (!th.cost && !th.unlock)) return true;
  return th.unlock ? unlockedCosmetics(u).theme.has(id) : u.owned.includes(id);
}
function themeList(u) {
  const now = season().key;
  return Object.entries(THEMES).map(([id, th]) => {
    const a = th.unlock && ACH.find((x) => x.id === th.unlock);
    return { id, name: th.name, vars: themeVars(id), owned: ownsTheme(u, id), cost: SHOP[id]?.cost || null,
      season: th.season || null, inSeason: !th.season || th.season === now, unlock: a?.name || null, how: a?.text || null };
  });
}

function award(u) {
  for (const a of ACH) {
    if (u.ach.includes(a.id) || a.val(u) < a.goal) continue;
    u.ach.push(a.id); u.gems += a.gems; touch(u);
    const extra = a.reward ? ` | Unlocked: ${a.reward.label}` : "";
    toast(u.id, `Achievement: ${a.name} (+${a.gems} gems${extra})`);
  }
  checkTrophies(u);
}

function migrate(u) {
  if (!u.publicId) { u.publicId = db.nextPublicUserId++; dirty.users.add(u.id); }
  else db.nextPublicUserId = Math.max(db.nextPublicUserId, Number(u.publicId) + 1);
  u.history ||= []; u.records ||= {};
  if (!Object.hasOwn(NUM_STYLES, u.numStyle)) u.numStyle = "classic";
  u.counters ||= {}; u.claimed ||= {}; u.best ||= {}; u.seasonBest ||= {}; u.owned ||= [];
  u.gear = { pickaxe: u.pickaxe ? 5 : 0, gloves: 0, amulet: 0, helmet: 0, lantern: 0, vest: 0, ...u.gear };
  delete u.pickaxe;
  const extra = {
    streak: 0, bestStreak: 0, bestBvs: 0, cellsTotal: 0, ach: [], trophies: [], loginDay: "", loginStreak: 0,
    dailyDone: "", dailyDay: "", dailyTime: 0,
    avatar: "shield", country: "", bio: "", friends: [],
    textFont: "default",
    grantedFonts: [], isAdmin: false, mod: null, mutedUntil: 0, bannedUntil: 0, banReason: "",
    privateProfile: false, hideOnline: false, hideStats: false, hideCountry: false, allowDMs: true, allowFriendRequests: true, blockedUsers: [],
    dungeonStats: { easy: { runs: 0, floors: 0, deepest: 0 }, normal: { runs: 0, floors: 0, deepest: 0 }, hard: { runs: 0, floors: 0, deepest: 0 }, nightmare: { runs: 0, floors: 0, deepest: 0 } },
    dungeonDifficulty: "normal",
  };
  for (const [k, v] of Object.entries(extra)) if (u[k] === undefined) u[k] = v;
  for (const d of ["easy", "normal", "hard", "nightmare"]) u.dungeonStats[d] ||= { runs: 0, floors: 0, deepest: 0 };
  if (!["easy", "normal", "hard", "nightmare"].includes(u.dungeonDifficulty)) u.dungeonDifficulty = "normal";
  if (ADMIN_USERS.has(String(u.name || "").toLowerCase())) u.isAdmin = true;
  if (u.theme && !Object.hasOwn(THEMES, u.theme)) u.theme = Object.hasOwn(RETIRED, u.theme) ? RETIRED[u.theme] : "classic";
  return u;
}

const CRAFT = {
  radar: { name: "Radar Charm", text: "Opens one safe square (solo and dungeon only)", cost: { gold: 250, iron: 8 } },
  shield: { name: "Shield Charm", text: "Blocks one mine in the dungeon", cost: { gold: 400, iron: 12 } },
};

function pay(u, cost) {
  if (Object.entries(cost).some(([k, v]) => u[k] < v)) return false;
  for (const [k, v] of Object.entries(cost)) u[k] -= v;
  return true;
}

function newUser(name, pass) {
  const salt = crypto.randomBytes(16).toString("hex");
  // Never grant administrator privileges based on registration order.
  const isAdmin = ADMIN_USERS.has(name.toLowerCase());
  return migrate({
    id: crypto.randomBytes(8).toString("hex"), name, salt, hash: hashPass(pass, salt), tokenHash: "",
    ...startingStats(isAdmin), isAdmin, created: Date.now(),
  });
}
function startingStats(isAdmin) {
  return {
    elo: 1000, peak: 1000, level: 1, xp: 0, gold: 25 + (ECON.welcome.gold || 0), iron: ECON.welcome.iron || 0, gems: 0, tokens: 0,
    radar: 0, shield: 0, owned: [], theme: "classic", title: isAdmin ? "Host" : "", club: "",
    textFont: isAdmin ? "neon" : "default", numStyle: "classic",
    season: season().id, counters: {}, claimed: {}, best: {}, seasonBest: {}, deepest: 0, seasonDeepest: 0,
    played: 0, won: 0, duelsWon: 0, duelsLost: 0,
  };
}
const hashPass = (p, salt) => crypto.scryptSync(p, salt, 32).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

function refresh(u) {
  const s = season();
  if (u.season === s.id) return null;
  const tier = rankIndex(u.peak);
  const reward = u.played ? { gold: ECON.seasonEnd.goldPerTier * (tier + 1), gems: ECON.seasonEnd.gemsPerTier * tier } : { gold: 0, gems: 0 };
  u.gold += reward.gold + u.tokens * ECON.seasonEnd.goldPerToken; u.gems += reward.gems; u.tokens = 0;
  u.elo = Math.round(1000 + (u.elo - 1000) / 2); u.peak = u.elo;
  u.seasonBest = {}; u.seasonDeepest = 0; u.season = s.id; touch(u);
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
  u.xp += Math.round(n * (1 + 0.1 * u.gear.amulet));
  while (u.xp >= u.level * 100) { u.xp -= u.level * 100; u.level++; u.gems++; Room.onLevel(u); }
}
function clubPoints(u, n) {
  const c = db.clubs[u.club];
  if (!c) return;
  if (c.season !== season().id) Object.assign(c, { season: season().id, points: 0 });
  c.points += n; touchClub(c);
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
  // Protect only the first clicked cell. Adjacent cells may contain mines,
  // so the first click is safe without guaranteeing a zero/opening.
  let pool = [...Array(w * h).keys()].filter((i) => i !== start);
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

function solvable(b, w, h, start) {
  const open = new Uint8Array(w * h), flag = new Uint8Array(w * h);
  let left = w * h - b.mine.reduce((a, v) => a + v, 0);
  const reveal = (i) => {
    const stack = [i];
    while (stack.length) {
      const c = stack.pop();
      if (open[c] || b.mine[c]) continue;
      open[c] = 1; left--;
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

// Ordinary boards are plain random: only the first square is kept safe. With noGuess the board is
// redrawn until logic alone can finish it, starting from that square.
function generate(w, h, m, start, noGuess = false, ms = 250) {
  let b = layMines(w, h, m, start);
  if (!noGuess) return { ...b, noGuess: false };
  for (const until = Date.now() + ms; ; b = layMines(w, h, m, start)) {
    if (solvable(b, w, h, start)) return { ...b, noGuess: true };
    if (Date.now() >= until) return { ...b, noGuess: false };
  }
}

function threeBV(b, w, h) {
  const seen = new Uint8Array(w * h);
  let score = 0;
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || b.mine[i] || b.num[i]) continue;
    score++;
    const stack = [i]; seen[i] = 1;
    while (stack.length) {
      const c = stack.pop();
      if (b.num[c]) continue;
      for (const n of neighbors(c, w, h)) if (!seen[n]) { seen[n] = 1; stack.push(n); }
    }
  }
  for (let i = 0; i < w * h; i++) if (!seen[i] && !b.mine[i]) score++;
  return score;
}

const boardZiNi = (b, w, h) => ZiNi.solve(w, h, [...Array(w * h).keys()].filter((i) => b.mine[i])).zini;

const MODES = {
  beginner: { w: 9, h: 9, m: 10, ...ECON.modes.beginner },
  intermediate: { w: 16, h: 16, m: 40, ...ECON.modes.intermediate },
  expert: { w: 30, h: 16, m: 99, ...ECON.modes.expert },
};
for (const base of ["beginner", "intermediate", "expert"]) MODES["ng_" + base] = { ...MODES[base], ...ECON.modes["ng_" + base], ng: true };
const baseMode = (mode) => String(mode).replace(/^ng_/, "");
const modeName = (mode) => (mode.startsWith("ng_") ? "No Guess " : "") + baseMode(mode)[0].toUpperCase() + baseMode(mode).slice(1);

const makeGame = (kind, mode, w, h, m) => ({
  kind, mode, w, h, m, board: null, open: new Set(), flags: new Set(),
  created: Date.now(), started: 0, ended: 0, status: "ready", assisted: false, boom: [], fresh: [],
  clicks: 0, leftClicks: 0, rightClicks: 0, chords: 0, replayFrames: [],
});

function ensureBoard(g, start) {
  if (g.board) return;
  g.first = start;
  // Flags put down before there were any mines mean nothing, and would stop the safe start from opening.
  g.unflagged = g.flags.size > 0; g.flags.clear();
  g.board = MODES[g.mode]?.ng ? generate(g.w, g.h, g.m, start, true, 4000) : generate(g.w, g.h, g.m, start, g.kind === "dungeon");
  g.started = Date.now(); g.status = "playing";
  g.replayFrames = [];
  if (g.lootPlan) {
    const near = new Set([start, ...neighbors(start, g.w, g.h)]);
    const spots = [...Array(g.w * g.h).keys()].filter((i) => !g.board.mine[i] && !near.has(i));
    for (const type of g.lootPlan) {
      if (!spots.length) break;
      g.loot.set(spots.splice(crypto.randomInt(spots.length), 1)[0], type);
    }
  }
}

function openCells(g, list) {
  let hit = -1;
  const stack = [...list];
  while (stack.length) {
    const i = stack.pop();
    if (g.open.has(i) || g.flags.has(i)) continue;
    if (g.board.mine[i]) { hit = i; continue; }
    g.open.add(i); g.fresh.push(i);
    if (!g.board.num[i]) stack.push(...neighbors(i, g.w, g.h));
  }
  return hit;
}
const cleared = (g) => g.open.size === g.w * g.h - g.m;

/* ---------------- sessions ---------------- */
const sockets = new Map();
const games = new Map();
const runs = new Map();
let queue = [];
const rooms = new Map();
const duels = new Map();
const pairCount = new Map();
let chatSeq = 1;
const chatLog = { global: [] };
const dmLog = new Map();
const dmLastSent = new Map();
let duelsLocked = false;

const send = (uid, msg) => {
  const ws = sockets.get(uid);
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
};
const toast = (uid, text) => send(uid, { t: "toast", text });
const broadcast = (msg) => { for (const id of sockets.keys()) send(id, msg); };

function logMod(admin, action, targetName, detail) {
  db.modLog = [{ ts: Date.now(), admin: admin.name, action, target: targetName, detail }, ...db.modLog.slice(0, 99)];
  modDirty = true;
  scheduleFlush();
}

/* Moderators. An admin picks what each one may do; admins can do everything.
   Every admin action below asks can(), so a hidden button is never the only thing in the way. */
const MOD_POWERS = ["delete_msg", "mute", "kick", "tempban", "ban", "unban", "clear_chat", "announce", "news", "rules", "words", "puzzles", "log"];
const MOD_LIMITS = { maxMute: [1, 10080, 60], maxBan: [1, 720, 24] }; // minutes, hours: [least, most, usual]
const MOD_MESSAGES = new Set(["admin_state", "admin_mod", "admin_delete_msg", "admin_clear_chat", "admin_announce", "admin_save_update", "admin_delete_update", "admin_words"]);
const can = (u, power) => !!u.isAdmin || u.mod?.[power] === true;
const isStaff = (u) => !!u.isAdmin || !!u.mod;
function modPowers(raw) {
  const out = {};
  for (const k of MOD_POWERS) if (raw?.[k] === true) out[k] = true;
  for (const [k, [least, most, usual]] of Object.entries(MOD_LIMITS)) { const n = Math.round(Number(raw?.[k])); out[k] = Number.isFinite(n) && n ? Math.min(most, Math.max(least, n)) : usual; }
  return out;
}
const adminRank = (x) => (!x.isAdmin ? (x.mod ? 0.5 : 0) : ADMIN_USERS.has(String(x.name).toLowerCase()) ? 2 : x.isOwner ? 1.5 : 1);
// The owner of the game, chosen once. Only an account that already existed can receive it, so registering the name later does nothing.
const OWNER = { name: "mrmcc", before: Date.UTC(2027, 0, 1, 17, 20) };
function grantOwner(u) {
  if (u.ownerGranted || String(u.name || "").toLowerCase() !== OWNER.name || (u.created || 0) >= OWNER.before) return false;
  u.ownerGranted = u.isOwner = u.isAdmin = true; u.mod = null; dirty.users.add(u.id);
  return true;
}
function adminUsersList() {
  return Object.values(db.users).map((u) => ({
    id: u.id, name: u.name, title: u.title, textFont: u.textFont, isAdmin: !!u.isAdmin, isMod: !!u.mod, mod: u.mod || null,
    level: u.level, elo: u.elo, peak: u.peak || u.elo, won: u.won || 0, played: u.played || 0, created: u.created || 0,
    streak: u.streak, gold: u.gold, gems: u.gems, iron: u.iron, tokens: u.tokens,
    mutedUntil: u.mutedUntil || 0, bannedUntil: u.bannedUntil || 0, banReason: u.banReason || "",
    online: sockets.has(u.id),
  })).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
}

function sendInventory(u, t) {
  send(u.id, { t: "inventory", id: t.id, name: t.name, money: { gold: t.gold, iron: t.iron, gems: t.gems, tokens: t.tokens, radar: t.radar, shield: t.shield },
    stones: Object.fromEntries(Object.keys(Tools.STONES).map((k) => [k, t.stones?.[k] || 0])),
    gear: Object.entries(GEAR).map(([id, g]) => ({ id, name: g.name, level: t.gear[id] || 0 })),
    tools: Room.toolsOf(t), equip: t.equip || [],
    owned: t.owned.map((key) => ({ key, name: SHOP[key.split(":")[0]]?.name || key })) });
}

function sendAdminState(u) {
  if (!isStaff(u)) return;
  // moderators get what their job needs, not everyone's wallet
  if (!u.isAdmin) return send(u.id, { t: "admin_state", users: adminUsersList().map(({ id, name, isAdmin, isMod, level, created, mutedUntil, bannedUntil, banReason, online }) => ({ id, name, isAdmin, isMod, level, created, mutedUntil, bannedUntil, banReason, online })),
    modLog: can(u, "log") ? db.modLog.slice(0, 50) : [], blockedWords: can(u, "words") ? db.blockedWords : [] });
  send(u.id, { t: "admin_state", users: adminUsersList(), modLog: db.modLog.slice(0, 50), duelsLocked, textFonts: Object.keys(TEXT_FONTS), blockedWords: db.blockedWords });
}

function profile(u) {
  const s = season();
  const quests = QUESTS.map((q) => {
    const done = counter(u, q.scope)[q.stat] || 0;
    return { ...q, have: Math.min(done, q.goal), claimed: u.claimed[q.id] === scopeId(q.scope) };
  });
  const club = db.clubs[u.club];
  const unl = unlockedCosmetics(u);
  const { salt, hash, tokenHash, counters, claimed, ipFingerprint, history, event, puzzles, pbs, ...pub } = u;
  return {
    t: "me",
    gear: Object.entries(GEAR).map(([id, g]) => ({ id, ...g, level: u.gear[id], cost: u.gear[id] < GEAR_MAX ? gearCost(u.gear[id]) : null })),
    achievements: ACH.map((a) => ({ id: a.id, name: a.name, text: a.text, gems: a.gems, have: Math.min(a.val(u), a.goal), goal: a.goal, done: u.ach.includes(a.id), reward: a.reward })),
    trophies: TROPHIES.map((t) => ({ id: t.id, tier: t.tier, name: t.name, desc: t.desc, done: u.trophies.includes(t.id) })),
    cosmetics: { textFont: TEXT_FONTS, numStyle: NUM_STYLES },
    unlocked: { textFont: [...unl.textFont], numStyle: [...unl.numStyle] },
    avatars: AVATARS, countries: COUNTRIES, themes: themeList(u),
    theme: { vars: themeVars(u.theme), night: !!THEMES[u.theme]?.night },
    canClaimDaily: u.loginDay !== dayId(),
    dailyPlayed: u.dailyDone === dayId(),
    friends: (u.friends || []).map((fid) => db.users[fid]).filter(Boolean).map((f) => ({
      id: f.id, name: f.name, avatar: f.avatar, country: f.country, textFont: f.textFont, isAdmin: f.isAdmin, isMod: !!f.mod,
      rank: rankName(f.elo), level: f.level, online: sockets.has(f.id), doing: doing(f.id),
    })),
    me: { ...pub, isOwner: !!(u.isOwner && u.isAdmin), tutorialDone: !!u.tutorialDone || u.played > 0, replays: (u.replays || []).slice(0, 50).map((r) => ({ id: r.id, gameId: r.gameId, mode: r.mode, result: r.result, assisted: !!r.assisted, time: r.time, created: r.created, moves: r.moves ?? (r.frames || []).length, floors: r.floorCount || (Array.isArray(r.floors) ? r.floors.length : 1) })), rank: rankName(u.elo), xpNeed: u.level * 100 },
    season: s, quests, craft: CRAFT, economy: { odds: ECON.odds, clubCost: ECON.clubCost, modes: ECON.modes, min3BV: ECON.min3BV,
      tools: { types: Tools.TYPES, stones: Tools.STONES, sources: Tools.STONE_SOURCE, rarities: Tools.RARITIES, odds: Tools.ODDS, cost: Tools.COST, drop: Tools.DROP, slots: Tools.SLOTS }, paidToday: Object.fromEntries(Object.keys(ECON.modes).map((m) => [m, Math.max(0, (ECON.modes[m].dailyPaidWins || 0) - (counter(u, "daily")["paid_" + m] || 0))])) },
    shop: Object.fromEntries(Object.entries(SHOP).filter(([, v]) => !v.season || v.season === s.key)),
    club: club && {
      name: club.name, tag: club.tag, owner: club.owner,
      points: club.season === s.id ? club.points : 0,
      members: club.members.map((id) => db.users[id]).filter(Boolean)
        .map((m) => ({ name: m.name, avatar: m.avatar, country: m.country, textFont: m.textFont, isAdmin: m.isAdmin, isMod: !!m.mod, rank: rankName(m.elo), online: sockets.has(m.id) })),
    },
  };
}
const sendMe = (u) => send(u.id, profile(u));

function view(g, run, partial = false) {
  const over = g.status === "won" || g.status === "lost";
  return {
    t: "game", partial, gameId: g.gameId || run?.gameId || null, ...(over && { clicks: g.clicks, leftClicks: g.leftClicks, rightClicks: g.rightClicks, chords: g.chords }), puzzle: g.puzzle, event: g.event, noFlags: g.noFlags, kind: g.kind, mode: g.mode, w: g.w, h: g.h, m: g.m, status: g.status,
    cells: (partial ? g.fresh : [...g.open]).map((i) => [i, g.board.num[i]]),
    flags: partial && !g.boom.length && !g.unflagged ? null : [...g.flags], boom: g.boom,
    mines: over && g.board ? [...g.board.mine.keys()].filter((i) => g.board.mine[i]) : [],
    elapsed: g.started ? (g.ended || Date.now()) - g.started : 0,
    noGuess: g.board ? g.board.noGuess : !!MODES[g.mode]?.ng,
    found: g.got ? [...g.got].map((i) => [i, g.loot.get(i)]) : [],
    run: run && {
      floor: run.floor, hearts: run.hearts, relics: run.relics, choices: run.choices, loot: run.loot, difficulty: run.difficulty,
      room: { id: run.room, ...ROOMS[run.room] }, goal: run.goal,
      lootFound: g.got?.size || 0, lootTotal: g.loot?.size || 0,
      nextBoss: run.floor % 5 === 0 ? "Boss floor" : 5 - (run.floor % 5),
      doors: run.doors.map((id) => ({ id, ...ROOMS[id] })),
      shop: run.shop ? Object.entries(WARES).map(([id, w]) => ({ id, ...w })) : null,
    },
  };
}
const sendGame = (uid, partial) => {
  const g = games.get(uid);
  if (g) send(uid, view(g, g.kind === "dungeon" ? runs.get(uid) : null, partial));
};

/* ---------------- dungeon ---------------- */
const RELICS = {
  heart: "Heart Container: +1 heart now", greed: "Greed Idol: +50% dungeon gold", scout: "Scout's Map: one free square opens on each floor",
  calm: "Calm Charm: 10% fewer mines", medic: "Field Medic: heal 1 heart every 3rd floor", satchel: "Satchel: +1 Radar Charm now",
  clover: "Lucky Clover: 2 extra chests on every floor", midas: "Midas Touch: chests give double gold", hourglass: "Hourglass: +50% time on timed goals",
  sage: "Sage's Tome: +50% dungeon XP", miner: "Ore Cart: +2 iron per floor", aegis: "Aegis: +2 Shield Charms now", prism: "Gem Prism: +1 gem every 2nd floor",
};

const ROOMS = {
  cavern: { name: "Cavern", text: "A normal floor.", mines: 1 },
  vault: { name: "Treasure Vault", text: "4 extra chests, a few more mines.", mines: 1.15 },
  den: { name: "Monster Den", text: "Many more mines. Double gold and +2 gems.", mines: 1.25 },
  camp: { name: "Campfire", text: "+1 heart and a small, easy board. Half gold.", mines: 0.7 },
  merchant: { name: "Merchant", text: "Buy supplies, then play a normal floor.", mines: 1 },
  golem: { name: "Boss: Stone Golem", text: "Extra mines. Win for +3 bonus gems.", mines: 1.2, boss: true },
  clock: { name: "Boss: Clockwork King", text: "Beat the clock for +5 bonus gems.", mines: 1, boss: true },
  frost: { name: "Boss: Frost Witch", text: "Your flags are frozen. Win for +5 bonus gems.", mines: 0.85, boss: true, noFlags: true },
};
const BOSSES = ["golem", "clock", "frost"];
const WARES = { heart: { name: "1 heart", price: 400 }, radar: { name: "1 Radar Charm", price: 250 }, shield: { name: "1 Shield Charm", price: 450 } };
const bossFor = (floor) => BOSSES[(floor / 5 - 1) % BOSSES.length];

function doorsFor(floor) {
  if (floor % 5 === 0) return [bossFor(floor)];
  const pool = ["vault", "den", "camp", "merchant"];
  const out = ["cavern"];
  while (out.length < 3) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out;
}

function goalFor(run, w, h) {
  const secs = Math.round(w * h * 0.9 * (run.relics.includes("hourglass") ? 1.5 : 1));
  if (run.room === "clock") return { type: "time", secs, text: `Clear within ${secs}s` };
  if (ROOMS[run.room].boss) return null;
  return [
    { type: "time", secs, text: `Clear within ${secs}s` },
    { type: "safe", text: "Clear without touching a mine" },
    { type: "noradar", text: "Clear without using Radar" },
  ][crypto.randomInt(3)];
}

const DUNGEON_DIFFICULTIES = {
  easy: { label: "Easy", mines: 0.78, hearts: 5, reward: 0.75, size: 0 },
  normal: { label: "Normal", mines: 1, hearts: 3, reward: 1, size: 0 },
  hard: { label: "Hard", mines: 1.22, hearts: 3, reward: 1.5, size: 2 },
  nightmare: { label: "Nightmare", mines: 1.42, hearts: 2, reward: 2.25, size: 3 },
};
function dungeonStat(u, difficulty) {
  return u.dungeonStats[difficulty] || (u.dungeonStats[difficulty] = { runs: 0, floors: 0, deepest: 0 });
}
function snapshotDungeonLeaderboard(u, difficulty) {
  const ds = dungeonStat(u, difficulty), counters = {};
  for (const scope of ["daily", "weekly", "season"]) {
    const c = counter(u, scope);
    counters[scope] = { id: c.id, floors: c.floors };
  }
  return {
    deepest: u.deepest || 0,
    seasonDeepest: u.seasonDeepest || 0,
    dungeonStats: { runs: ds.runs || 0, floors: ds.floors || 0, deepest: ds.deepest || 0 },
    counters,
  };
}
function invalidateDungeonLeaderboard(u, run) {
  if (!run || run.assisted) return;
  run.assisted = true;
  const snap = run.officialSnapshot;
  if (snap) {
    u.deepest = snap.deepest;
    u.seasonDeepest = snap.seasonDeepest;
    Object.assign(dungeonStat(u, run.difficulty), snap.dungeonStats);
    for (const scope of ["daily", "weekly", "season"]) {
      const before = snap.counters[scope], current = u.counters && u.counters[scope];
      if (!before || !current || current.id !== before.id) continue;
      if (before.floors === undefined) delete current.floors;
      else current.floors = before.floors;
    }
  }
  for (const [clubId, contribution] of Object.entries(run.clubPointsCounted || {})) {
    const club = db.clubs[clubId];
    if (club && club.season === contribution.season && contribution.count > 0) {
      club.points = Math.max(0, (club.points || 0) - contribution.count);
      touchClub(club);
    }
  }
  run.clubPointsCounted = {};
  touch(u);
}
function floorGame(run) {
  const f = run.floor, room = ROOMS[run.room], diff = DUNGEON_DIFFICULTIES[run.difficulty] || DUNGEON_DIFFICULTIES.normal, small = run.room === "camp" ? 2 : 0;
  const w = Math.min(8 + f + diff.size, 24) - small, h = Math.min(8 + Math.floor(f * 0.6) + Math.floor(diff.size / 2), 16) - small;
  let density = Math.min(Math.min(0.11 + f * 0.008, 0.22) * room.mines * diff.mines, 0.34);
  if (run.relics.includes("calm")) density *= 0.9;
  const g = makeGame("dungeon", "dungeon", w, h, Math.floor(w * h * density));
  const extra = (run.room === "vault" ? 4 : 0) + (run.relics.includes("clover") ? 2 : 0);
  g.lootPlan = [...Array(1 + extra).fill("chest")];
  if (chance(12)) g.lootPlan.push("potion");
  if (chance(4)) g.lootPlan.push("gem");
  if (chance(5)) g.lootPlan.push("scroll");
  g.loot = new Map(); g.got = new Set();
  run.goal = goalFor(run, w, h);
  return g;
}

// pick up everything on squares that have just been opened
function collect(u, run) {
  const g = run.game;
  for (const [i, type] of g.loot) {
    if (g.got.has(i) || !g.open.has(i)) continue;
    g.got.add(i);
    if (type === "chest") {
      const gold = Math.floor(goldFor(u, (8 + run.floor * 3) * (run.relics.includes("midas") ? 2 : 1)) * (g.assisted ? 0.5 : 1));
      u.gold += gold; run.loot += gold; toast(u.id, `Chest found: +${gold} gold`);
    } else if (type === "potion") { run.hearts++; toast(u.id, "Potion found: +1 heart"); }
    else if (type === "gem") { if (chance(10)) { u.gems++; toast(u.id, "Gem found: +1 gem"); } else toast(u.id, "The gem was cracked and unusable."); }
    else { u.radar++; toast(u.id, "Scroll found: +1 Radar Charm"); }
    touch(u);
  }
}

function enterRoom(u, run, room) {
  run.room = room; run.doors = []; run.shop = false;
  if (room === "camp") run.hearts++;
  run.game = floorGame(run);
  if (run.game && run.gameId) run.game.gameId = run.gameId;
  freeOpening(u, run); games.set(u.id, run.game);
}

function safeHidden(g) {
  const list = [];
  for (let i = 0; i < g.w * g.h; i++) if (!g.board.mine[i] && !g.open.has(i) && !g.flags.has(i)) list.push(i);
  return list.length ? list[crypto.randomInt(list.length)] : -1;
}

function freeOpening(u, run) {
  if (!run.relics.includes("scout") && !chance(20 * u.gear.lantern)) return;
  const g = run.game, start = crypto.randomInt(g.w * g.h);
  ensureBoard(g, start); openCells(g, [start]); collect(u, run);
}

function dungeonReplayFloor(run, g, result) {
  if (!g?.board || !Array.isArray(g.replayFrames) || !g.replayFrames.length) return null;
  const ended = g.ended || Date.now();
  return {
    floor: run.floor, room: ROOMS[run.room]?.name || run.room, result,
    time: +Math.max(0, (ended - (g.started || ended)) / 1000).toFixed(2),
    w: g.w, h: g.h, m: g.m, nums: Array.from(g.board.num),
    mines: [...g.board.mine.keys()].filter(i => g.board.mine[i]),
    frames: g.replayFrames.slice(0, 5000), truncated: !!g.replayTruncated, cursor: g.cursor || []
  };
}
function endRun(u, run, abandoned = false) {
  if (run.game && run.game.status !== "won") {
    run.game.ended ||= Date.now();
    run.cellsOpened += run.game.cellsOpened || 0;
    run.replayFloors ||= [];
    const last = dungeonReplayFloor(run, run.game, run.game.status === "lost" ? "Lost" : "Abandoned");
    if (last && !run.replayFloors.some(f => f.floor === last.floor)) run.replayFloors.push(last);
  }
  const floors = run.replayFloors || [];
  if (floors.length && Number.isSafeInteger(Number(run.gameId))) {
    const last = floors[floors.length - 1], result = floors.some(f => f.result === "Lost") ? "Lost" : "Abandoned";
    const replay = {
      id: crypto.randomBytes(8).toString("hex"), gameId: Number(run.gameId),
      mode: "Dungeon (" + run.difficulty + ")", result, assisted: !!run.assisted,
      time: +floors.reduce((sum, f) => sum + (Number(f.time) || 0), 0).toFixed(2),
      created: Date.now(), w: last.w, h: last.h, m: last.m, nums: last.nums,
      mines: last.mines, frames: last.frames, truncated: floors.some(f => f.truncated), floors
    };
    replay.cursor = last.cursor || [];
    keepReplay(u, replay);
    Runs.addHistory(u, { gameId: replay.gameId, mode: "dungeon", result, assisted: replay.assisted, verified: false, time: replay.time, created: replay.created, w: replay.w, h: replay.h, m: replay.m });
    publishReplay(u, replay);
  }
  runs.delete(u.id);
  // An abandoned run must not retain any rewards or progression earned inside it.
  if (abandoned && run.accountSnapshot) {
    for (const key of Object.keys(u)) delete u[key];
    Object.assign(u, structuredClone(run.accountSnapshot));
    touch(u);
    toast(u.id, "Run abandoned. All rewards and progression from this run were rolled back.");
    return;
  }
  if (!run.assisted) {
    u.deepest = Math.max(u.deepest, run.floor - 1);
    u.seasonDeepest = Math.max(u.seasonDeepest, run.floor - 1);
    const ds = dungeonStat(u, run.difficulty); ds.deepest = Math.max(ds.deepest, run.floor - 1);
    if (run.cellsOpened > 0) { count(u, "cells", run.cellsOpened); u.cellsTotal += run.cellsOpened; }
    award(u);
  }
  touch(u);
  toast(u.id, "Run over. Floors cleared: " + (run.floor - 1) + ", gold earned: " + run.loot + (run.assisted ? " (unranked — Radar used)" : "") + ".");
}

function floorCleared(u, run) {
  if (!checkMoves(u, run.game, `Dungeon floor ${run.floor}`)) invalidateDungeonLeaderboard(u, run);
  const g = run.game, boss = !!ROOMS[run.room].boss;
  run.replayFloors ||= [];
  const floorReplay = dungeonReplayFloor(run, g, "Won");
  if (floorReplay && !run.replayFloors.some(f => f.floor === floorReplay.floor)) run.replayFloors.push(floorReplay);
  const roomGold = run.room === "den" || boss ? 2 : run.room === "camp" ? 0.5 : 1;
  const rewardMult = (DUNGEON_DIFFICULTIES[run.difficulty]?.reward || 1) * (g.assisted ? 0.5 : 1);
  let gold = goldFor(u, Math.round((10 + run.floor * 5) * rewardMult * (run.relics.includes("greed") ? 1.5 : 1) * roomGold));
  const iron = Math.floor((1 + u.gear.gloves + (run.relics.includes("miner") ? 2 : 0)) * rewardMult * 0.65);
  let gems = 0;
  if (boss && chance(15)) gems += 1;
  if (run.room === "den" && chance(8)) gems += 1;
  if (run.room === "golem" && chance(10)) gems += 1;
  const goal = run.goal;
  let note = "";
  if (goal) {
    const took = (Date.now() - g.started) / 1000;
    const met = goal.type === "time" ? took <= goal.secs : goal.type === "safe" ? !g.boom.length : !g.assisted;
    if (met) {
      const bonus = goldFor(u, Math.round((2 + run.floor) * rewardMult));
      gold += bonus;
      const bonusGems = chance(run.room === "clock" ? 12 : 4) ? 1 : 0;
      gems += bonusGems;
      note = "Goal met: +" + bonus + " gold" + (bonusGems ? ", +1 gem" : "") + " (included above)";
    } else note = "Goal missed this time";
  }
  if (run.room === "frost" && chance(12)) gems += 1;
  if (run.relics.includes("prism") && run.floor % 2 === 0) gems++;
  const xp = Math.floor((5 + run.floor * 2) * 0.5 * (run.relics.includes("sage") ? 1.5 : 1) * (g.assisted ? 0.5 : 1));
  if (g.assisted) { gems = Math.floor(gems * 0.5); note = [note, "Radar used: this floor's material rewards were reduced by 50%."].filter(Boolean).join(" "); }
  const paid = g.fast ? 0 : 1; // a script earns nothing
  if (!paid) { gold = gems = 0; note = FAST_NOTE; }
  u.gold += gold; u.iron += iron * paid; u.gems += gems; run.loot += gold;
  addXP(u, xp * paid);
  run.cellsOpened += g.cellsOpened || 0;
  const topaz = !run.assisted && !g.assisted && Room.onFloor(u, run.floor, boss);
  if (!run.assisted) {
    count(u, "floors");
    const clubId = u.club, club = db.clubs[clubId];
    clubPoints(u, 1);
    const updatedClub = db.clubs[clubId];
    if (club && updatedClub && updatedClub.season === season().id) {
      run.clubPointsCounted[clubId] ||= { season: season().id, count: 0 };
      run.clubPointsCounted[clubId].count++;
    }
    u.deepest = Math.max(u.deepest, run.floor); u.seasonDeepest = Math.max(u.seasonDeepest, run.floor);
    const ds = dungeonStat(u, run.difficulty); ds.floors++; ds.deepest = Math.max(ds.deepest, run.floor);
  }
  if (run.relics.includes("medic") && run.floor % 3 === 0) run.hearts++;
  const pool = Object.keys(RELICS).filter((k) => ["heart", "satchel", "aegis"].includes(k) || !run.relics.includes(k));
  const trophies = [];
  run.choices = [];
  while (run.choices.length < 3 && pool.length) {
    const k = pool.splice(crypto.randomInt(pool.length), 1)[0];
    run.choices.push({ id: k, text: RELICS[k] });
  }
  const time = Math.max(0.01, (Date.now() - g.started) / 1000), bv = threeBV(g.board, g.w, g.h), zini = boardZiNi(g.board, g.w, g.h), clicks = Math.max(1, g.clicks);
  send(u.id, {
    t: "win_popup", mode: "Dungeon Floor " + run.floor + (boss ? " (Boss)" : ""), note, time: +time.toFixed(2), bv, bvs: +(bv / time).toFixed(2), zini,
    eff: Math.round((bv / clicks) * 100), clicks, cps: +(clicks / time).toFixed(2),
    found: { stones: topaz ? ["topaz"] : [] }, gains: { gold, iron: iron * paid, xp: xp * paid, gems }, streak: u.streak, bestStreak: u.bestStreak, pb: false, assisted: run.assisted || g.assisted, reducedRewards: g.assisted, runLoot: run.loot, trophies,
  });
}

/* ---------------- moves ---------------- */
function streak(u, won) { u.streak = won ? u.streak + 1 : 0; u.bestStreak = Math.max(u.bestStreak, u.streak); }

// Popular runs (a leaderboard link, say) are read again and again; keep the newest few in memory.
const REPLAY_CACHE_MAX = 100;
const replayCache = new Map();
function cacheReplay(id, record) {
  replayCache.delete(id);
  replayCache.set(id, record);
  if (replayCache.size > REPLAY_CACHE_MAX) replayCache.delete(replayCache.keys().next().value);
}

const analysisCache = new Map();
async function findReplay(u, id) {
  // old accounts carry full tapes in the account itself
  const own = (u.replays || []).find((r) => Number(r.gameId) === Number(id) && r.frames);
  if (own) return own;
  if (pendingReplays.has(id)) return pendingReplays.get(id);
  if (replayCache.has(String(id))) return replayCache.get(String(id));
  if (REDIS_URL) {
    try { const raw = await redis(["HGET", "ms:games", id]); if (raw) { const rec = JSON.parse(raw); cacheReplay(String(id), rec); return rec; } }
    catch (e) { console.error("game lookup failed:", e.message); }
  }
  return db.games[id] || null;
}
async function publishReplay(u, replay) {
  try {
    const id = Number(replay.gameId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error("Replay has no reserved game ID");
    const record = { ...replay, ownerId: u.id, player: u.name };
    if (REDIS_URL) {
      await redisPipe([["HSET", "ms:games", String(id), JSON.stringify(record)], ["ZADD", "ms:game_index", String(record.created), String(id)]]);
      cacheReplay(String(id), record);
    } else { db.games[String(id)] = record; dirty.games.add(String(id)); scheduleFlush(); }
    touch(u);
  } catch (e) {
    if (REDIS_URL && pendingReplays.size < 200 && replay?.gameId) pendingReplays.set(String(replay.gameId), { ...replay, ownerId: u.id, player: u.name });
    scheduleFlush();
    console.error("public replay save failed, queued for retry:", redact(e.message)); toast(u.id, "Your run ended, but its public replay link could not be saved yet. It will be retried. The result is still in your account history."); }
}
// Turns a finished board into a history entry and a stored replay.
function saveRun(u, g, result) {
  if (!g.board || !g.gameId || !SAVED_KINDS.has(g.kind)) return null;
  g.ended ||= Date.now();
  const time = +Math.max(0.01, (g.ended - g.started) / 1000).toFixed(2), bv = threeBV(g.board, g.w, g.h);
  const mode = g.kind === "daily" ? "daily" : g.mode, clicks = Math.max(1, g.clicks), won = result === "Won";
  const verified = won && !g.assisted && !["custom", "puzzle", "event"].includes(mode) && !g.fast && Runs.plausible(time, bv, g.clicks);
  const zini = won ? boardZiNi(g.board, g.w, g.h) : undefined;
  const entry = { gameId: g.gameId, mode, result, zini, assisted: !!g.assisted, ...(g.fast && { fast: true }), verified, time, started: g.started, created: g.ended, w: g.w, h: g.h, m: g.m,
    bv, bvs: won ? +(bv / time).toFixed(2) : 0, eff: won ? Math.round((bv / clicks) * 100) : 0,
    clicks: g.clicks, leftClicks: g.leftClicks, rightClicks: g.rightClicks, chords: g.chords };
  Runs.addHistory(u, entry);
  Runs.addRecord(u, mode, result);
  const replay = { ...entry, id: crypto.randomBytes(8).toString("hex"), mode: g.kind === "daily" ? "Daily" : g.mode, nums: Array.from(g.board.num),
    mines: [...g.board.mine.keys()].filter((i) => g.board.mine[i]), frames: (g.replayFrames || []).slice(0, 5000), truncated: !!g.replayTruncated, event: g.event,
    cursor: g.cursor || [] };
  keepReplay(u, replay);
  publishReplay(u, replay);
  touch(u);
  return replay;
}
// The account keeps only a small index entry; the full tape lives in the replay store.
function keepReplay(u, replay) {
  const { frames, cursor, nums, mines, floors, ...meta } = replay;
  meta.moves = frames?.length || 0;
  if (floors) meta.floorCount = floors.length;
  u.replays = [meta, ...(u.replays || []).filter((r) => r.gameId !== replay.gameId)].slice(0, 50);
}
function finishSolo(u, g, won) {
  if (won) checkMoves(u, g, modeName(g.mode));
  g.status = won ? "won" : "lost"; g.ended = Date.now(); u.played++;
  const daily = g.kind === "daily";
  // a custom board is paid according to how hard it is
  const custom = !daily && g.mode === "custom";
  const mode = daily ? ECON.modes.daily : custom ? { ...Difficulty.reward(g.w, g.h, g.m), dailyPaidWins: ECON.customPaidWins } : MODES[g.mode];
  if (g.cellsOpened > 0 && !g.assisted && g.mode !== "custom") { count(u, "cells", g.cellsOpened); u.cellsTotal += g.cellsOpened; }
  const replay = saveRun(u, g, won ? "Won" : "Lost");
  const time = Math.max(0.01, (g.ended - g.started) / 1000), bv = won ? threeBV(g.board, g.w, g.h) : 0;
  const official = !g.assisted && (!won || (!g.fast && Runs.plausible(time, bv, g.clicks)));
  if (mode && !custom && official) streak(u, won);
  if (won) {
    const zini = replay?.zini ?? boardZiNi(g.board, g.w, g.h);
    const speed = +(bv / time).toFixed(2), clicks = Math.max(1, g.clicks), cps = +(clicks / time).toFixed(2), eff = Math.round((bv / clicks) * 100);
    if (official) u.won++;
    if (custom && official && g.kind === "solo" && Difficulty.contraband(g.w, g.h, g.m)) Room.onHardWin(u, Difficulty.CONTRABAND.percent);
    let gold = 0, iron = 0, xp = 0, gems = 0, pb = false, note = "", pbs = [], loot = null;
    const run = { gameId: g.gameId, time: +time.toFixed(2), bv, clicks, zini };
    if (mode) {
      const rewardMult = g.fast ? 0 : g.assisted ? 0.5 : official ? 1 : 0;
      let paidWin = false;
      const paid = counter(u, "daily"), paidKey = "paid_" + (daily ? "daily" : g.mode);
      xp = Math.floor(mode.xp * rewardMult);
      if (bv < ECON.min3BV) note = `Boards under ${ECON.min3BV} 3BV pay no materials.`;
      else if ((paid[paidKey] || 0) >= mode.dailyPaidWins) { note = `You've had today's ${mode.dailyPaidWins} paid wins on this board. XP is halved until midnight UTC.`; xp = Math.floor(xp / 2); }
      else if (rewardMult) {
        paid[paidKey] = (paid[paidKey] || 0) + 1; paidWin = true;
        gold = mode.gold ? Math.floor(goldFor(u, mode.gold) * rewardMult) : 0;
        iron = Math.floor((mode.iron + (mode.iron ? u.gear.gloves : 0)) * rewardMult);
      }
      u.gold += gold; u.iron += iron; addXP(u, xp);
      if (official && !custom) {
        pbs = Runs.personalBests(u, daily ? "daily" : g.mode, run);
        count(u, "wins");
        if (baseMode(g.mode) !== "beginner") count(u, "hardWins");
        if (!g.rightClicks) count(u, "noFlagWins");
        if (baseMode(g.mode) === "expert") count(u, "expertWins");
        if (g.mode === "beginner" && time < 15) count(u, "fastBeginner");
        clubPoints(u, baseMode(g.mode) === "expert" ? 5 : baseMode(g.mode) === "beginner" ? 1 : 2);
        u.bestBvs = Math.max(u.bestBvs, speed);
        if (daily) { u.dailyDay = dayId(); u.dailyTime = +time.toFixed(2); if (chance(ECON.dailyGemChance)) { u.gems += 1; gems = 1; } }
        else {
          if (!u.best[g.mode] || time < u.best[g.mode]) { u.best[g.mode] = +time.toFixed(2); pb = true; }
          if (!u.seasonBest[g.mode] || time < u.seasonBest[g.mode]) u.seasonBest[g.mode] = +time.toFixed(2);
        }
        if (paidWin) { loot = Room.onWin(u, daily ? "daily" : g.mode, { gold, xp }, { eff, time, board: daily ? "intermediate" : baseMode(g.mode) }); gold += loot.extra.gold; iron += loot.extra.iron; xp += loot.extra.xp; gems += loot.extra.gems; }
      } else if (!g.assisted) note = FAST_NOTE;
    }
    if (custom) note = `${note} Difficulty ${Difficulty.score(g.w, g.h, g.m)}: ${Difficulty.name(Difficulty.score(g.w, g.h, g.m))}.`.trim();
    const trophies = official ? checkTrophies(u) : [];
    send(u.id, {
      t: "win_popup", result: "Cleared", replayId: replay?.id || null, mode: daily ? "Daily Board" : modeName(g.mode), time: +time.toFixed(2), bv, bvs: speed, zini, eff, clicks, cps, note,
      leftClicks: g.leftClicks || 0, rightClicks: g.rightClicks || 0, chords: g.chords || 0,
      gameId: g.gameId || null, created: g.ended, w: g.w, h: g.h, m: g.m,
      custom, toolBonus: loot?.extra, found: loot?.found, gains: { gold, iron, xp, gems }, streak: u.streak, bestStreak: u.bestStreak, pb, pbs, details: Runs.details(g, run), assisted: g.assisted, reducedRewards: g.assisted, trophies,
    });
  }
  if (official) award(u);
  touch(u);
}

let dailyCache = null;
function dailyBoard() {
  if (dailyCache?.id === dayId()) return dailyCache;
  const id = dayId(), w = 16, h = 16, m = 40, start = 8 * w + 8;
  let board, n = 0;
  const rand = (max) => crypto.createHmac("sha256", REDIS_TOKEN || "local").update(`${id}:${n++}`).digest().readUInt32BE(0) % max;
  for (let tries = 0; tries < 60; tries++) {
    const pool = [...Array(w * h).keys()].filter((i) => i !== start), mine = new Uint8Array(w * h);
    for (let k = 0; k < m; k++) mine[pool.splice(rand(pool.length), 1)[0]] = 1;
    const num = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) num[i] = neighbors(i, w, h).reduce((a, c) => a + mine[c], 0);
    board = { mine, num, noGuess: solvable({ mine, num }, w, h, start) };
    if (board.noGuess) break;
  }
  return (dailyCache = { id, w, h, m, start, board });
}

function recordReplayFrame(g, pressed, action, at, tap) {
  if (!g.board || !g.replayFrames) return;
  if (tap && (g.taps ||= []).length < 5000) g.taps.push(tap);
  if (g.replayFrames.length >= 5000) { g.replayTruncated = true; return; }
  const opened = [...g.open].slice(g._replayOpenCount || 0);
  g._replayOpenCount = g.open.size;
  g.replayFrames.push([Math.max(0, at - g.started), opened, [...g.flags], [...g.boom], pressed, action]);
}
// Looks at how a won board was played. A script's win is kept in the history but earns nothing.
function checkMoves(u, g, what) {
  g.fast = Runs.tooFast(g.taps);
  if (g.fast) logMod({ name: "System" }, "FAST_MOVES", u.name, `${what} #${g.gameId || runs.get(u.id)?.gameId || "?"}: ${g.fast}`);
  return !g.fast;
}
const FAST_NOTE = "No person can click that fast, so this run does not count and pays nothing.";
// The board result is already decided here; rewards and history must not stop it reaching the player.
function settle(u, g, finish) {
  try { finish(); } catch (e) {
    console.error("could not record finished run", g.gameId, e?.stack || e);
    touch(u);
    toast(u.id, "Your game finished, but some of its rewards or history could not be saved.");
  }
}
function applyMove(u, g, type, i, tap) {
  const pressedAt = Date.now();
  if (g.status !== "ready" && g.status !== "playing") return;
  const duel = g.kind === "duel" ? duels.get(u.id) : null;
  if (duel && (duel.over || Date.now() < duel.startsAt)) return;
  const run = g.kind === "dungeon" ? runs.get(u.id) : null;
  if (run && run.choices.length) return;
  if (g.kind === "practice" && g.status === "ready") { g.started = Date.now(); g.status = "playing"; }

  if (type === "flag") {
    if (run && ROOMS[run.room].noFlags) return;
    if (g.noFlags) return toast(u.id, "Flags are off in this event.");
    if (!g.open.has(i) && !g.boom.includes(i)) { g.flags.has(i) ? g.flags.delete(i) : g.flags.add(i); g.clicks++; g.rightClicks++; recordReplayFrame(g, i, "flag", pressedAt, tap); }
    return;
  }
  g.fresh = [];
  let targets;
  if (type === "reveal") {
    if (g.flags.has(i) || g.open.has(i)) return;
    ensureBoard(g, i); g.clicks++; g.leftClicks++; targets = [i];
  } else {
    if (!g.board || !g.open.has(i)) return;
    const around = neighbors(i, g.w, g.h);
    if (around.filter((n) => g.flags.has(n) || g.boom.includes(n)).length !== g.board.num[i]) return;
    targets = around.filter((n) => !g.open.has(n) && !g.flags.has(n) && !g.boom.includes(n));
    if (!targets.length) return;
    g.clicks++; g.chords++;
  }
  const before = g.open.size, hit = openCells(g, targets), opened = g.open.size - before;
  if (opened && g.kind !== "practice" && !["custom", "puzzle"].includes(g.mode)) {
    if (g.kind === "duel") { count(u, "cells", opened); u.cellsTotal += opened; }
    else g.cellsOpened = (g.cellsOpened || 0) + opened;
  }
  if (run) collect(u, run);
  // the mine goes in first, so the replay shows the move that lost
  if (hit >= 0) g.boom.push(hit);
  recordReplayFrame(g, i, type, pressedAt, tap);

  if (hit >= 0) {
    if (duel) return endDuel(duel, duel.players.find((p) => p !== u.id), `${u.name} hit a mine`);
    if (run) {
      if (chance(6 * u.gear.vest)) toast(u.id, "Your Blast Vest absorbed the blast!");
      else if (u.shield > 0) { u.shield--; toast(u.id, "Shield Charm absorbed the blast."); }
      else run.hearts--;
      g.flags.add(hit); touch(u);
      if (run.hearts <= 0) { g.status = "lost"; endRun(u, run); }
      else if (cleared(g)) { g.status = "won"; floorCleared(u, run); }
      send(u.id, view(g, run)); return sendMe(u);
    }
    settle(u, g, () => finishBoard(u, g, false));
  } else if (cleared(g)) {
    if (duel) return endDuel(duel, u.id, `${u.name} cleared the board`);
    if (run) { g.status = "won"; g.ended = Date.now(); floorCleared(u, run); }
    else settle(u, g, () => finishBoard(u, g, true));
  }
  if (duel) sendDuel(duel);
  sendGame(u.id, true);
  if (g.status !== "playing") sendMe(u);
}

/* ---------------- puzzles ---------------- */
const SAVED_KINDS = new Set(["solo", "daily", "puzzle", "event"]);
const finishPractice = (u, g, won) => { g.status = won ? "won" : "lost"; g.ended = Date.now(); };
const finishBoard = (u, g, won) => (g.kind === "practice" ? finishPractice : g.kind === "puzzle" ? finishPuzzle : g.kind === "event" ? finishEvent : finishSolo)(u, g, won);
const puzzleById = (id) => (typeof id !== "string" ? null : Puzzles.official.get(id) || (Object.hasOwn(db.puzzles, id) ? db.puzzles[id] : null));
function puzzleRow(u, p) {
  return { id: p.id, name: p.name, by: p.by ? db.users[p.by]?.name || p.byName : "BVForge", mine: p.by === u.id, w: p.w, h: p.h, m: p.mines.length,
    tier: p.tier, score: p.score, plays: p.plays || 0, solves: p.solves || 0, best: p.best || null, solved: u.puzzles?.[p.id] || 0, created: p.created || 0 };
}
const puzzleList = (u) => [...Puzzles.official.values(), ...Object.values(db.puzzles)].map((p) => puzzleRow(u, p));
function finishPuzzle(u, g, won) {
  const fair = !won || checkMoves(u, g, `Puzzle "${g.puzzle.name}"`);
  g.status = won ? "won" : "lost"; g.ended = Date.now();
  const replay = saveRun(u, g, won ? "Won" : "Lost"), p = puzzleById(g.puzzle.id);
  if (!won) return;
  const time = +Math.max(0.01, (g.ended - g.started) / 1000).toFixed(2), clicks = Math.max(1, g.clicks);
  u.puzzles ||= {};
  const first = !u.puzzles[g.puzzle.id], own = p?.by === u.id;
  let xp = 0;
  if (fair && first && p && !own) {
    p.solves = (p.solves || 0) + 1;
    const day = counter(u, "daily");
    if ((day.puzzles || 0) < 15) { day.puzzles = (day.puzzles || 0) + 1; xp = 15 + 10 * p.score; xp = Math.min(150, xp); addXP(u, xp); }
  }
  if (fair) u.puzzles[g.puzzle.id] = Math.min(time, u.puzzles[g.puzzle.id] || Infinity);
  if (fair && p && !own && (!p.best || time < p.best.time)) p.best = { name: u.name, time };
  if (p?.by) touchPuzzle(p);
  send(u.id, { t: "win_popup", result: "Solved", replayId: replay?.id || null, mode: `Puzzle: ${g.puzzle.name}`, puzzleId: g.puzzle.id, time, clicks, cps: +(clicks / time).toFixed(2), leftClicks: g.leftClicks, rightClicks: g.rightClicks, chords: g.chords, gameId: g.gameId, created: g.ended, w: g.w, h: g.h, m: g.m,
    note: !fair ? FAST_NOTE : first ? "" : "You had already solved this one, so it pays no XP.", gains: { gold: 0, iron: 0, xp, gems: 0 }, streak: u.streak, bestStreak: u.bestStreak });
  touch(u);
}

/* ---------------- weekly event ---------------- */
const eventBoards = new Map();
function eventBoard(week, n) {
  const key = `${week}:${n}`, spec = Events.forWeek(week).boards[n];
  if (eventBoards.has(key)) return eventBoards.get(key);
  const { w, h, m } = MODES[spec], start = Math.floor(h / 2) * w + Math.floor(w / 2);
  let draws = 0, board;
  const rand = (max) => crypto.createHmac("sha256", REDIS_TOKEN || "local").update(`event:${key}:${draws++}`).digest().readUInt32BE(0) % max;
  for (let tries = 0; tries < 4000; tries++) {
    const pool = [...Array(w * h).keys()].filter((i) => i !== start), mine = new Uint8Array(w * h);
    for (let k = 0; k < m; k++) { const j = k + rand(pool.length - k); [pool[k], pool[j]] = [pool[j], pool[k]]; mine[pool[k]] = 1; }
    const num = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) num[i] = neighbors(i, w, h).reduce((a, c) => a + mine[c], 0);
    board = { mine, num, noGuess: solvable({ mine, num }, w, h, start) };
    if (board.noGuess) break;
  }
  if (eventBoards.size > 12) eventBoards.clear();
  const made = { w, h, m, start, board };
  eventBoards.set(key, made);
  return made;
}
function eventEntry(u) {
  if (u.event?.week !== weekId()) { settleEvents(); u.event = { week: weekId(), boards: {} }; }
  return u.event;
}
const eligible = (u) => !u.bannedUntil || u.bannedUntil < Date.now();
function settleEvents() {
  const now = weekId(), old = new Map();
  for (const u of Object.values(db.users)) if (u.event && u.event.week !== now) (old.get(u.event.week) || old.set(u.event.week, []).get(u.event.week)).push(u);
  for (const [week, users] of old) {
    const ranked = Events.standings(week, users.filter(eligible));
    for (const row of ranked) {
      const u = db.users[row.id], prize = Events.prize(row.place);
      u.gold += prize.gold; u.gems += prize.gems;
      if (row.place <= 3) { u.medals ||= [0, 0, 0]; u.medals[row.place - 1]++; }
      u.lastEvent = { week, place: row.place, of: ranked.length, cleared: row.cleared, score: row.score };
      toast(u.id, `Weekly event over: you finished ${row.place} of ${ranked.length}. +${prize.gold} gold${prize.gems ? `, +${prize.gems} gems` : ""}`);
    }
    for (const u of users) { u.event = null; touch(u); }
  }
}
function finishEvent(u, g, won, result = won ? "Won" : "Lost") {
  if (won) checkMoves(u, g, "Weekly event");
  g.status = won ? "won" : result === "Lost" ? "lost" : "abandoned"; g.ended = Date.now(); u.played++;
  const replay = saveRun(u, g, result), { n, week } = g.event;
  const time = +Math.max(0.01, (g.ended - g.started) / 1000).toFixed(2), bv = threeBV(g.board, g.w, g.h), clicks = Math.max(1, g.clicks);
  const counts = won && !g.fast && Runs.plausible(time, bv, g.clicks);
  if (g.cellsOpened > 0) { count(u, "cells", g.cellsOpened); u.cellsTotal += g.cellsOpened; }
  // a board finished after the week rolled over no longer counts
  if (u.event?.week === week) u.event.boards[n] = { status: won && !counts ? "Lost" : result, time, clicks, gameId: g.gameId };
  let loot = null;
  if (counts) { u.won++; count(u, "wins"); addXP(u, 80); loot = Room.onWin(u, "event", { gold: 0, xp: 80 }, { eff: Math.round((bv / clicks) * 100), time, board: baseMode(Events.forWeek(week).boards[n]) }); award(u); }
  touch(u);
  if (won) send(u.id, { t: "win_popup", result: "Cleared", replayId: replay?.id || null, mode: `Weekly event, board ${n + 1}`, event: true, time, bv, bvs: +(bv / time).toFixed(2), zini: replay?.zini ?? null, details: Runs.details(g, { time, bv, clicks, zini: replay?.zini }),
    eff: Math.round((bv / clicks) * 100), clicks, cps: +(clicks / time).toFixed(2), leftClicks: g.leftClicks, rightClicks: g.rightClicks, chords: g.chords, gameId: g.gameId, created: g.ended, w: g.w, h: g.h, m: g.m,
    note: counts ? "" : FAST_NOTE, toolBonus: loot?.extra, found: loot?.found, gains: { gold: 0, iron: loot?.extra.iron || 0, xp: counts ? 80 + loot.extra.xp : 0, gems: loot?.extra.gems || 0 }, streak: u.streak, bestStreak: u.bestStreak });
  sendCompete(u);
}
function sendCompete(u) {
  settleEvents();
  const week = weekId(), event = Events.forWeek(week), mine = u.event?.week === week ? u.event.boards : {};
  const person = (p) => ({ id: p.id, name: p.name, avatar: p.avatar, country: p.hideCountry ? "" : p.country, textFont: p.textFont, isAdmin: p.isAdmin, isMod: !!p.mod });
  const table = Events.standings(week, Object.values(db.users).filter((p) => p.event?.week === week && eligible(p)));
  const past = Object.values(db.users).filter((p) => p.lastEvent?.week === Events.previous(week) && p.lastEvent.place <= 3).sort((a, b) => a.lastEvent.place - b.lastEvent.place);
  send(u.id, { t: "compete", ends: Events.ends(week), name: event.name, rule: event.rule, unit: event.unit, noFlags: !!event.noFlags,
    boards: event.boards.map((mode, n) => ({ n, mode: modeName(mode), result: mine[n] || null })),
    rows: table.slice(0, 50).map((r) => ({ ...person(db.users[r.id]), ...r })), me: table.find((r) => r.id === u.id) || null, entrants: table.length,
    podium: past.map((p) => ({ ...person(p), place: p.lastEvent.place, cleared: p.lastEvent.cleared, score: p.lastEvent.score })), lastUnit: Events.forWeek(Events.previous(week)).unit,
    medals: u.medals || [0, 0, 0], next: Events.forWeek(Events.following(week)).name, prizes: [1, 2, 3, 4].map(Events.prize) });
}
// a shared-position game (puzzle or event board) opens with its starting squares already showing
async function startFixed(u, kind, spec, extra) {
  abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
  const g = makeGame(kind, kind, spec.w, spec.h, spec.m);
  g.gameId = await reserveGameId();
  Object.assign(g, extra, { board: spec.board, started: Date.now(), status: "playing" });
  openCells(g, spec.start);
  recordReplayFrame(g, spec.start[0], "reveal", g.started);
  games.set(u.id, g);
  return g;
}

/* ---------------- duels ---------------- */
function leaveLobby(uid) { queue = queue.filter((q) => q.uid !== uid); for (const [name, r] of rooms) if (r.host === uid) rooms.delete(name); }
async function startDuel(a, b, mode) {
  leaveLobby(a); leaveLobby(b);
  const { w, h, m } = MODES[mode], start = Math.floor(h / 2) * w + Math.floor(w / 2), board = generate(w, h, m, start, true, 1000), startsAt = Date.now() + 3000;
  const ids = await Promise.all([reserveGameId(), reserveGameId()]);
  const duel = { players: [a, b], mode, startsAt, over: false, votes: new Set(), gameIds: ids };
  for (let index = 0; index < duel.players.length; index++) {
    const uid = duel.players[index], g = makeGame("duel", mode, w, h, m);
    Object.assign(g, { gameId: ids[index], board, started: startsAt, status: "playing" });
    openCells(g, [start]);
    recordReplayFrame(g, start, "reveal", startsAt);
    games.set(uid, g); duels.set(uid, duel);
    send(uid, { t: "countdown", ms: 3000 }); sendGame(uid);
  }
  sendDuel(duel);
}
function sendDuel(duel, result) {
  const players = duel.players.map((id) => {
    const u = db.users[id], g = games.get(id), total = g ? g.w * g.h - g.m : 1;
    return { id, name: u.name, avatar: u.avatar, country: u.country, textFont: u.textFont, isAdmin: u.isAdmin, isMod: !!u.mod, elo: u.elo, rank: rankName(u.elo), progress: duels.get(id) === duel && g ? Math.floor((g.open.size / total) * 100) : 0 };
  });
  duel.players.forEach((id) => { if (duels.get(id) === duel) send(id, { t: "duel", players, you: id, over: duel.over, votes: duel.votes.size, result }); });
}
function endDuel(duel, winnerId, reason) {
  if (duel.over) return;
  duel.over = true;
  const w = db.users[winnerId], l = db.users[duel.players.find((p) => p !== winnerId)];
  const key = dayId() + ":" + [w.id, l.id].sort().join(":"), played = pairCount.get(key) || 0, won = games.get(winnerId);
  const fair = !won || checkMoves(w, won, `Duel against ${l.name}`);
  if (fair) pairCount.set(key, played + 1); else reason += ", but no person can click that fast, so this duel does not count";
  const rated = fair && played < 5; let delta = 0;
  if (rated) {
    delta = Math.max(1, Math.round(32 * (1 - 1 / (1 + 10 ** ((l.elo - w.elo) / 400)))));
    w.elo += delta; l.elo = Math.max(100, l.elo - delta); w.peak = Math.max(w.peak, w.elo);
    const mode = MODES[duel.mode];
    w.gold += goldFor(w, mode.gold * 2); w.iron += mode.iron + w.gear.gloves;
    addXP(w, mode.xp); addXP(l, 10); count(w, "wins"); count(w, "pvpWins"); clubPoints(w, 5); Room.onDuel(w);
  }
  if (fair) { w.duelsWon++; l.duelsLost++; }
  w.played++; l.played++;
  award(w); award(l); touch(w); touch(l);
  for (const id of duel.players) {
    if (duels.get(id) !== duel) continue;
    const g = games.get(id), player = db.users[id];
    if (!g || !player) continue;
    g.status = id === winnerId ? "won" : "lost"; g.ended = Date.now();
    if (g.board && g.replayFrames?.length && g.gameId) {
      const replay = {
        id: crypto.randomBytes(8).toString("hex"), gameId: g.gameId,
        mode: "Duel · " + duel.mode, result: id === winnerId ? "Won" : "Lost",
        assisted: false, time: +Math.max(0, (g.ended - g.started) / 1000).toFixed(2),
        created: g.ended, w: g.w, h: g.h, m: g.m,
        nums: Array.from(g.board.num),
        mines: [...g.board.mine.keys()].filter(i => g.board.mine[i]),
        frames: g.replayFrames.slice(0, 5000), truncated: !!g.replayTruncated, cursor: g.cursor || []
      };
      keepReplay(player, replay);
      Runs.addHistory(player, { gameId: replay.gameId, mode: "duel", result: replay.result, assisted: false, verified: false, time: replay.time, created: replay.created, w: g.w, h: g.h, m: g.m });
      publishReplay(player, replay);
    }
    sendGame(id); sendMe(player);
  }
  sendDuel(duel, { winner: w.name, winnerId, reason, delta, rated });
}
function leaveDuel(uid) {
  const duel = duels.get(uid); if (!duel) return;
  const other = duel.players.find((p) => p !== uid);
  if (!duel.over) endDuel(duel, other, "Opponent left");
  duels.delete(uid); games.delete(uid);
  if (duels.get(other) === duel) toast(other, "Opponent left the room.");
}

/* ---------------- leaderboards ---------------- */
// Where this player stands on each difficulty's all-time best-time board.
function placements(p) {
  const out = {};
  const live = Object.values(db.users).filter((u) => !u.hideStats && (!u.bannedUntil || u.bannedUntil < Date.now()));
  for (const mode of Object.keys(MODES)) {
    const mine = p.best?.[mode];
    if (!mine) continue;
    const times = live.map((u) => u.best?.[mode]).filter((t) => t > 0);
    out[mode] = { place: times.filter((t) => t < mine).length + 1, of: times.length };
  }
  return out;
}

function leaderboard(type) {
  const sid = season().id, users = Object.values(db.users).filter((u) => !u.bannedUntil || u.bannedUntil < Date.now()), cur = users.filter((u) => u.season === sid);
  const label = (u) => (db.clubs[u.club] ? `[${db.clubs[u.club].tag}] ` : "") + u.name;
  const replayFor = (u, mode, daily = false) => (u.replays || [])
    .filter((r) => r.result === "Won" && !r.assisted && (daily ? r.mode === "Daily" && utcDay(r.created) === dayId() : r.mode === mode))
    .sort((a, b) => Number(a.time) - Number(b.time))[0]?.gameId || null;
  const top = (list, val, asc, replayMode = null, daily = false) => list.filter((u) => val(u) !== undefined && (asc || val(u) > 0)).sort((a, b) => (asc ? val(a) - val(b) : val(b) - val(a))).slice(0, 25)
    .map((u) => ({ id: u.id, name: label(u), avatar: u.avatar, country: u.country, textFont: u.textFont, isAdmin: u.isAdmin, isMod: !!u.mod, value: val(u), gameId: replayMode ? replayFor(u, replayMode) : daily ? replayFor(u, "", true) : null }));
  const [scope, mode, metric, period] = type.split(":");
  if (scope === "pr") {
    const lower = Runs.METRICS[metric];
    return users.filter((u) => !u.hideStats).map((u) => ({ u, s: Runs.score(u.history, mode, metric, period) })).filter((x) => x.s)
      .sort((a, b) => (lower ? a.s.value - b.s.value : b.s.value - a.s.value)).slice(0, 50)
      .map(({ u, s }) => ({ id: u.id, name: label(u), avatar: u.avatar, country: u.hideCountry ? "" : u.country, textFont: u.textFont, isAdmin: u.isAdmin, isMod: !!u.mod, value: s.value, gameId: s.gameId }));
  }
  if (scope === "rating") return top(cur.filter((u) => u.duelsWon + u.duelsLost > 0), (u) => u.elo);
  if (scope === "season" && isMode(mode)) return top(cur, (u) => u.seasonBest[mode], true, mode);
  if (scope === "alltime" && isMode(mode)) return top(users, (u) => u.best[mode], true, mode);
  if (scope === "daily") return top(users.filter((u) => u.dailyDay === dayId()), (u) => u.dailyTime, true, null, true);
  const simple = { dungeon: (u) => (u.season === sid ? u.seasonDeepest : 0), deepest: (u) => u.deepest, wins: (u) => u.won, duels: (u) => u.duelsWon, streak: (u) => u.bestStreak, speed: (u) => u.bestBvs, winrate: (u) => u.played >= 10 ? +(u.won / u.played * 100).toFixed(2) : 0, duelrate: (u) => u.duelsWon + u.duelsLost >= 10 ? +(u.duelsWon / (u.duelsWon + u.duelsLost) * 100).toFixed(2) : 0, level: (u) => u.level, gold: (u) => u.gold, gems: (u) => u.gems, cells: (u) => u.cellsTotal, achievements: (u) => u.ach.length, trophies: (u) => u.trophies.length, gear: gearScore };
  if (Object.hasOwn(simple, scope)) return top(users, simple[scope]);
  if (scope === "clubs") return Object.values(db.clubs).map((c) => ({ name: `[${c.tag}] ${c.name} (${c.members.length})`, value: c.season === sid ? c.points : 0 })).sort((a, b) => b.value - a.value).slice(0, 25);
  return [];
}

/* ---------------- who is online ---------------- */
const invites = new Map();
function doing(id) {
  if (duels.has(id) && !duels.get(id).over) return "Duelling";
  if (queue.some((q) => q.uid === id)) return "Looking for a duel";
  const g = games.get(id); if (!g || g.status === "ready") return "In the lobby";
  return g.kind === "dungeon" ? `Dungeon floor ${runs.get(id)?.floor || 1}` : g.kind === "daily" ? "Daily board" : g.kind === "event" ? "Weekly event" : g.kind === "puzzle" ? "Solving a puzzle" : g.kind === "practice" ? "Practising" : `Sweeping ${modeName(g.mode)}`;
}
let lastCount = -1;
function broadcastCount() { if (sockets.size === lastCount) return; lastCount = sockets.size; for (const id of sockets.keys()) send(id, { t: "count", n: sockets.size }); }

/* ---------------- messages ---------------- */
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v)) || lo));
const userById = (id) => (typeof id === "string" && Object.hasOwn(db.users, id) ? db.users[id] : null);
const isDuelMode = (m) => isMode(m) && !MODES[m].ng;
const isMode = (m) => typeof m === "string" && Object.hasOwn(MODES, m);
const sameHash = (a, b) => typeof a === "string" && typeof b === "string" && a.length > 0 && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const utcDay = (ts) => new Date(Number(ts) || 0).toISOString().slice(0, 10);
// several lines are fine here, other control characters are not
const cleanLines = (v, n) => String(v || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e]/g, "").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, n);
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, "").trim().slice(0, n);
// A replay shows the whole board. Today's daily board is shared by everyone, so nobody may open someone else's
// replay of it until their own try is over (otherwise it is a map of every mine).
function dailyReplayLocked(u, replay) {
  // the same goes for this week's event boards
  if (replay?.event && replay.ownerId !== u.id && replay.event.week === weekId()) return !["Won", "Lost", "Abandoned"].includes(u.event?.week === weekId() ? u.event.boards[replay.event.n]?.status : "");
  if (!replay || replay.mode !== "Daily" || replay.ownerId === u.id) return false;
  if (utcDay(replay.created) !== dayId()) return false;
  const g = games.get(u.id);
  return u.dailyDone !== dayId() || !!(g && g.kind === "daily" && g.status === "playing");
}
function abandon(u) {
  const g = games.get(u.id);
  if (!g || g.status !== "playing" || !SAVED_KINDS.has(g.kind)) return;
  if (g.kind === "event") return finishEvent(u, g, false, "Abandoned");
  g.status = "abandoned"; g.ended = Date.now();
  saveRun(u, g, "Abandoned");
  if (g.mode !== "custom" && g.kind !== "puzzle") streak(u, false);
}

// Deletes an account and everything that points at it. The caller checks permission first.
function removeAccount(u) {
  const id = u.id;
  abandon(u); if (duels.has(id)) leaveDuel(id); leaveLobby(id);
  for (const p of Object.values(db.users)) {
    if (!p.friends?.includes(id) && !p.blockedUsers?.includes(id)) continue;
    p.friends = (p.friends || []).filter((x) => x !== id); p.blockedUsers = (p.blockedUsers || []).filter((x) => x !== id); touch(p);
  }
  for (const c of Object.values(db.clubs)) {
    if (!c.members.includes(id)) continue;
    c.members = c.members.filter((x) => x !== id);
    if (c.owner === id) c.owner = c.members[0] || "";
    if (!c.members.length) delete db.clubs[c.id];
    touchClub(c);
  }
  Room.release(id); delete db.users[id]; dirty.users.add(id); scheduleFlush(); games.delete(id); runs.delete(id);
  sockets.get(id)?.close(4000, "Account deleted"); sockets.delete(id);
  for (const [key] of dmLog) if (key.split(":").includes(id)) dmLog.delete(key);
  flush();
}
const KEPT_ON_RESET = ["id", "name", "salt", "hash", "tokenHash", "publicId", "created", "isAdmin", "mod", "mutedUntil", "bannedUntil", "banReason", "ipFingerprint", "avatar", "country", "bio", "friends", "blockedUsers",
  "privateProfile", "hideOnline", "hideStats", "hideCountry", "allowDMs", "allowFriendRequests", "club", "tutorialDone",
  "dailyDone", "dailyDay", "loginDay"]; // the last three so a reset cannot hand out today's rewards twice
function resetAccount(u) {
  abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id); games.delete(u.id); runs.delete(u.id);
  const kept = Object.fromEntries(KEPT_ON_RESET.filter((k) => u[k] !== undefined).map((k) => [k, u[k]]));
  Room.release(u.id);
  for (const k of Object.keys(u)) delete u[k];
  Object.assign(u, migrate({ ...startingStats(kept.isAdmin), ...kept }));
  touch(u); flush();
  if (sockets.has(u.id)) { sendMe(u); toast(u.id, "An administrator reset your account's progress."); sockets.get(u.id).close(4001, "Account reset"); }
}
const Guide = require("./lib/guide");
const Room = require("./lib/toolroom")({ db, touch, touchTool, touchMarket, send, sendMe, toast, pay, clean, addXP, isOnline: (id) => sockets.has(id) });
let hideWords = Words.makeFilter();
function sendLatestUpdate(id, fresh = false) {
  const last = db.updates.filter((p) => p.type !== "rules").reduce((a, b) => (b.ts > (a?.ts || 0) ? b : a), null);
  send(id, { t: "updates_latest", ts: last?.ts || 0, title: last?.title || "", fresh });
}
const handlers = {
  ...Room.handlers,
  ping(u) { send(u.id, { t: "pong" }); },
  async solo(u, msg) {
    // A click meant for the board before this one (such as "Play again" while an event board was still loading)
    // must not give up a one-try board the player has not seen yet.
    const now = games.get(u.id);
    if (now?.status === "playing" && ["daily", "event"].includes(now.kind) && msg.seen !== now.kind) return sendGame(u.id);
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    const g = isMode(msg.mode) ? makeGame("solo", msg.mode, MODES[msg.mode].w, MODES[msg.mode].h, MODES[msg.mode].m) : makeGame("solo", "custom", int(msg.w, 5, 50), int(msg.h, 5, 40), int(msg.m, 1, int(msg.w, 5, 50) * int(msg.h, 5, 40) - 10));
    g.gameId = await reserveGameId();
    games.set(u.id, g); sendGame(u.id);
  },
  // the board you just played, once more. It is known by now, so it is never saved, paid or ranked
  tutorial_done(u) { if (!u.tutorialDone) { u.tutorialDone = true; touch(u); } },
  retry(u) {
    const old = games.get(u.id); if (!old?.board || !["solo", "practice"].includes(old.kind) || duels.has(u.id)) return toast(u.id, "There is no board to restart.");
    abandon(u); leaveLobby(u.id);
    const g = makeGame("practice", old.mode, old.w, old.h, old.m); g.board = old.board; g.first = old.first;
    openCells(g, [g.first]); games.set(u.id, g); sendGame(u.id);
  },
  async daily(u) {
    const d = dailyBoard();
    if (u.dailyDone === d.id) return games.get(u.id)?.kind === "daily" ? sendGame(u.id) : toast(u.id, "You've had today's try. A new board arrives at midnight UTC.");
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    const g = makeGame("daily", "daily", d.w, d.h, d.m); g.gameId = await reserveGameId(); Object.assign(g, { board: d.board, started: Date.now(), status: "playing" });
    openCells(g, [d.start]); games.set(u.id, g); u.dailyDone = d.id; touch(u); sendGame(u.id); sendMe(u);
  },
  puzzle_list(u) { send(u.id, { t: "puzzles", list: puzzleList(u) }); },
  puzzle_check(u, msg) {
    const draft = Puzzles.parse(msg), report = draft.error ? draft : Puzzles.grade(draft);
    if (!msg.publish || report.error) return send(u.id, { t: "puzzle_report", ...report });
    const name = hideWords(clean(msg.name, 40)), own = Object.values(db.puzzles).filter((p) => p.by === u.id), key = Puzzles.key(draft);
    const refuse = name.length < 3 ? "Give the puzzle a name of at least 3 characters."
      : u.mutedUntil > Date.now() ? "You are muted, so you cannot publish puzzles right now."
      : own.length >= Puzzles.MAX_PER_USER ? `You can have ${Puzzles.MAX_PER_USER} puzzles published. Delete one first.`
      : Object.keys(db.puzzles).length >= Puzzles.MAX_TOTAL ? "The puzzle list is full right now."
      : own.some((p) => Date.now() - p.created < 30000) ? "Wait half a minute between puzzles."
      : [...Puzzles.official.values(), ...Object.values(db.puzzles)].some((p) => Puzzles.key(p) === key) ? "That exact puzzle has already been published." : "";
    if (refuse) return send(u.id, { t: "puzzle_report", ...report, error: refuse });
    const p = { id: "p" + crypto.randomBytes(6).toString("hex"), name, by: u.id, byName: u.name, w: draft.w, h: draft.h, mines: draft.mines, start: draft.start, tier: report.tier, score: report.score, created: Date.now(), plays: 0, solves: 0 };
    db.puzzles[p.id] = p; touchPuzzle(p);
    send(u.id, { t: "puzzle_report", ...report, published: p.id }); handlers.puzzle_list(u);
  },
  puzzle_delete(u, msg) {
    const p = typeof msg.id === "string" && Object.hasOwn(db.puzzles, msg.id) ? db.puzzles[msg.id] : null;
    if (!p || (p.by !== u.id && !can(u, "puzzles"))) return toast(u.id, "You can only delete your own puzzles.");
    delete db.puzzles[p.id]; touchPuzzle(p);
    if (p.by !== u.id) logMod(u, "delete puzzle", p.byName, p.name);
    handlers.puzzle_list(u);
  },
  async puzzle_play(u, msg) {
    const p = puzzleById(msg.id); if (!p) return toast(u.id, "That puzzle has been removed.");
    const mine = new Uint8Array(p.w * p.h); for (const i of p.mines) mine[i] = 1;
    const num = Uint8Array.from(mine, (_, i) => neighbors(i, p.w, p.h).reduce((a, c) => a + mine[c], 0));
    if (p.by !== u.id) { p.plays = (p.plays || 0) + 1; if (p.by) touchPuzzle(p); }
    await startFixed(u, "puzzle", { w: p.w, h: p.h, m: p.mines.length, start: p.start, board: { mine, num, noGuess: true } }, { puzzle: { id: p.id, name: p.name, tier: p.tier } });
    sendGame(u.id);
  },
  guide(u) { send(u.id, { t: "guide", sections: Guide({ ECON, Tools, ACH, SHOP, GEAR, CRAFT, WARES, QUESTS, RANKS, THEMES, goldFor, prize: Events.prize }) }); },
  compete(u) { sendCompete(u); },
  async event_play(u, msg) {
    const week = weekId(), event = Events.forWeek(week), n = Number(msg.n);
    if (!Number.isInteger(n) || !event.boards[n]) return;
    const entry = eventEntry(u), done = entry.boards[n], active = games.get(u.id);
    if (done?.status === "playing" && active?.kind === "event" && active.event.n === n && active.status === "playing") return sendGame(u.id);
    if (done) return toast(u.id, "You get one try per event board, and you have used this one.");
    entry.boards[n] = { status: "playing" }; touch(u);
    const b = eventBoard(week, n);
    await startFixed(u, "event", { ...b, start: [b.start] }, { event: { week, n }, noFlags: !!event.noFlags });
    sendGame(u.id);
  },
  login_reward(u) {
    if (u.loginDay === dayId()) return;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    u.loginStreak = u.loginDay === yesterday ? u.loginStreak + 1 : 1; u.loginDay = dayId();
    const gold = 2 + Math.min(u.loginStreak - 1, 6), gems = u.loginStreak % 7 === 0 && chance(10) ? 1 : 0, iron = chance(20) ? 1 : 0;
    u.gold += gold; u.gems += gems; u.iron += iron;
    toast(u.id, `Day ${u.loginStreak}: +${gold} gold${iron ? ", +1 iron" : ""}${gems ? ", +1 gem" : ""}`);
    award(u); touch(u); sendMe(u);
  },
  setProfile(u, msg) {
    if (msg.avatar !== undefined && AVATARS.includes(msg.avatar)) u.avatar = msg.avatar;
    if (typeof msg.avatarData === "string" && msg.avatarData.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(msg.avatarData)) u.avatar = msg.avatarData;
    if (msg.country !== undefined && COUNTRIES.includes(msg.country)) u.country = msg.country;
    if (msg.bio !== undefined) u.bio = hideWords(clean(msg.bio, 80));
    touch(u); sendMe(u);
  },
  accountPrefs(u, msg) {
    for (const key of ["privateProfile","hideOnline","hideStats","hideCountry","allowDMs","allowFriendRequests"]) if (typeof msg[key] === "boolean") u[key] = msg[key];
    touch(u); sendMe(u); toast(u.id, "Account settings saved.");
  },
  accountBlock(u, msg) {
    const name = clean(msg.name, 16).toLowerCase();
    const target = Object.values(db.users).find(p => p.name.toLowerCase() === name);
    if (!target || target.id === u.id) return toast(u.id, "Player not found.");
    u.blockedUsers = [...new Set([...(u.blockedUsers || []), target.id])];
    u.friends = (u.friends || []).filter(id => id !== target.id);
    touch(u); sendMe(u); toast(u.id, target.name + " blocked.");
  },
  accountUnblock(u, msg) {
    u.blockedUsers = (u.blockedUsers || []).filter(id => id !== String(msg.id || ""));
    touch(u); sendMe(u); toast(u.id, "Player unblocked.");
  },
  accountPassword(u, msg) {
    const oldPass = String(msg.oldPass || "").slice(0,100), newPass = String(msg.newPass || "").slice(0,100);
    if (bucket("reauth:" + u.id).n >= 5) return toast(u.id, "Too many wrong passwords. Wait a few minutes.");
    const oldHash = Buffer.from(hashPass(oldPass, u.salt), "hex"), savedHash = Buffer.from(u.hash, "hex");
    if (oldHash.length !== savedHash.length || !crypto.timingSafeEqual(oldHash, savedHash)) { bucket("reauth:" + u.id).n++; return toast(u.id, "Current password is incorrect."); }
    if (newPass.length < 8) return toast(u.id, "Use at least 8 characters for the new password.");
    u.salt = crypto.randomBytes(16).toString("hex"); u.hash = hashPass(newPass, u.salt);
    const secret = crypto.randomBytes(24).toString("hex"); u.tokenHash = sha(secret);
    touch(u); send(u.id, { t: "account_reauth" }); toast(u.id, "Password changed. Please log in again.");
  },
  accountLogoutAll(u) {
    const secret = crypto.randomBytes(24).toString("hex"); u.tokenHash = sha(secret); touch(u);
    send(u.id, { t: "account_reauth" });
  },
  accountDelete(u, msg) {
    const pass = String(msg.pass || "").slice(0,100);
    if (bucket("reauth:" + u.id).n >= 5) return toast(u.id, "Too many wrong passwords. Wait a few minutes.");
    const got = Buffer.from(hashPass(pass, u.salt), "hex"), saved = Buffer.from(u.hash, "hex");
    if (got.length !== saved.length || !crypto.timingSafeEqual(got, saved)) { bucket("reauth:" + u.id).n++; return toast(u.id, "Password is incorrect. Account was not deleted."); }
    if (ADMIN_USERS.has(u.name.toLowerCase())) return toast(u.id, "This name is set as the site admin. Change ADMIN_USERS first, or someone else could register it.");
    removeAccount(u);
  },
  equip(u, msg) {
    const { kind, id } = msg;
    if (kind === "theme") { if (Object.hasOwn(THEMES, id) && ownsTheme(u, id)) { u.theme = id; touch(u); sendMe(u); } return; }
    const unl = unlockedCosmetics(u);
    if (typeof kind === "string" && Object.hasOwn(unl, kind) && unl[kind].has(id)) { u[kind] = id; touch(u); sendMe(u); toast(u.id, "Style equipped."); }
    else toast(u.id, "That style is still locked. Unlock its achievement first.");
  },
  upgrade(u, msg) {
    if (!Object.hasOwn(GEAR, msg.id) || u.gear[msg.id] >= GEAR_MAX) return;
    if (!pay(u, gearCost(u.gear[msg.id]))) return toast(u.id, "Not enough materials.");
    u.gear[msg.id]++; award(u); touch(u); sendMe(u);
  },
  online(u) {
    const list = [...sockets.keys()].slice(0, 100).map((id) => db.users[id]).filter(Boolean)
      .filter((p) => !p.hideOnline || p.id === u.id)
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, country: p.hideCountry ? "" : p.country, textFont: p.textFont, isAdmin: p.isAdmin, isMod: !!p.mod, online: true, rank: rankName(p.elo), level: p.level, doing: doing(p.id) }));
    send(u.id, { t: "online", list });
  },
  async game_get(u, msg) {
    const id = String(msg.id || ""); if (!/^[0-9]{1,12}$/.test(id)) return toast(u.id, "Invalid game link.");
    const active = games.get(u.id);
    if (active && Number(active.gameId || runs.get(u.id)?.gameId) === Number(id) && (active.status === "ready" || active.status === "playing" || runs.has(u.id))) return sendGame(u.id);
    const replay = await findReplay(u, id);
    if (!replay) return toast(u.id, "Replay not found yet, or this run is still in progress on another account.");
    if (dailyReplayLocked(u, replay)) return toast(u.id, "That board stays hidden until you have finished your own try.");
    send(u.id, { t: "replay", replay, gameId: Number(id) });
  },
  async replay_get(u, msg) {
    const own = (u.replays || []).find((r) => r.id === String(msg.id || ""));
    const replay = own && (own.frames ? own : await findReplay(u, String(own.gameId)));
    if (!replay) return toast(u.id, "Replay not found.");
    send(u.id, { t: "replay", replay, gameId: replay.gameId });
  },
  cursor(u, msg) {
    const g = games.get(u.id);
    if (g && Number(msg.gameId) === Number(g.gameId || runs.get(u.id)?.gameId)) Runs.addCursor(g, msg.points, msg.now);
  },
  async analyze(u, msg) {
    const id = Number(msg.id);
    if (!Number.isSafeInteger(id) || id < 1) return;
    const replay = await findReplay(u, String(id));
    if (dailyReplayLocked(u, replay)) return send(u.id, { t: "analysis", gameId: id, error: "Finish your own try at this board first." });
    let report = analysisCache.get(id);
    if (!report) {
      if (!replay?.nums || !replay.frames?.length) return send(u.id, { t: "analysis", gameId: id, error: "There are no saved moves to analyse for this run." });
      const frames = replay.frames.map((f) => (Array.isArray(f) ? f : [f.at, f.opened || [], f.flags || [], f.boom || [], f.pressed ?? -1, f.action || "reveal"]));
      report = analyze({ w: replay.w, h: replay.h, m: replay.m, nums: replay.nums, frames });
      analysisCache.set(id, report);
      if (analysisCache.size > 200) analysisCache.delete(analysisCache.keys().next().value);
    }
    send(u.id, { t: "analysis", gameId: id, ...report });
  },
  history(u) { send(u.id, { t: "history", rows: u.history || [], summary: Runs.summary(u.history), records: u.records || {} }); },
  profile(u, msg) {
    const p = Object.hasOwn(db.users, msg.id) ? db.users[msg.id] : Object.values(db.users).find(x => String(x.publicId) === String(msg.id)); if (!p) return;
    if (p.privateProfile && p.id !== u.id && !p.friends.includes(u.id)) return toast(u.id, "This profile is private.");
    const owner = p.id === u.id, hideStats = p.hideStats && !owner;
    send(u.id, { t: "profile", p: { runs: hideStats ? null : Runs.summary(p.history), records: hideStats ? null : (p.records || {}), place: hideStats ? {} : placements(p), id: p.id, publicId: p.publicId, name: p.name, title: p.title, avatar: p.avatar, country: p.hideCountry && !owner ? "" : p.country, textFont: p.textFont, isAdmin: p.isAdmin, isMod: !!p.mod, rank: rankName(p.elo), elo: p.elo, level: p.level, won: hideStats ? 0 : p.won, played: hideStats ? 0 : p.played, duelsWon: hideStats ? 0 : p.duelsWon, duelsLost: hideStats ? 0 : p.duelsLost, streak: hideStats ? 0 : p.streak, bestStreak: hideStats ? 0 : p.bestStreak, bestBvs: hideStats ? 0 : p.bestBvs, deepest: hideStats ? 0 : p.deepest, dungeonStats: hideStats ? {} : p.dungeonStats, best: hideStats ? {} : p.best, achievements: hideStats ? 0 : p.ach.length, trophies: hideStats ? 0 : p.trophies.length, trophyList: hideStats ? [] : TROPHIES.filter(t => p.trophies.includes(t.id)).map(t => ({ id: t.id, tier: t.tier, name: t.name, desc: t.desc })), trophyTotal: TROPHIES.length, gear: hideStats ? 0 : gearScore(p), bio: p.bio || "", tools: Room.showcase(p), isFriend: (u.friends || []).includes(p.id), club: db.clubs[p.club]?.name || "", created: p.created || 0, online: p.hideOnline && !owner ? false : sockets.has(p.id), replays: hideStats ? [] : (p.replays || []).filter(r => r.gameId).slice(0, 10).map(r => ({ gameId: r.gameId, mode: r.mode, result: r.result, time: r.time, created: r.created })) } });
  },
  challenge(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    if (msg.id === u.id || !sockets.has(msg.id) || !isDuelMode(msg.mode)) return toast(u.id, "That player isn't available.");
    if (duels.has(msg.id) && !duels.get(msg.id).over) return toast(u.id, "They're in a duel right now.");
    invites.set(msg.id, { from: u.id, mode: msg.mode, until: Date.now() + 30000 });
    send(msg.id, { t: "invite", name: u.name, mode: msg.mode }); toast(u.id, "Challenge sent.");
  },
  async accept(u) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    const inv = invites.get(u.id); invites.delete(u.id);
    if (!inv || inv.until < Date.now() || !sockets.has(inv.from)) return toast(u.id, "That challenge expired.");
    leaveDuel(u.id); leaveDuel(inv.from); await startDuel(inv.from, u.id, inv.mode);
  },
  async dungeon(u, msg) {
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    let run = runs.get(u.id);
    if (msg.restart && run) { endRun(u, run, true); run = null; }
    if (!run) {
      const difficulty = ["easy", "normal", "hard", "nightmare"].includes(msg.difficulty) ? msg.difficulty : (u.dungeonDifficulty || "normal");
      u.dungeonDifficulty = difficulty;
      const ds = dungeonStat(u, difficulty), officialSnapshot = snapshotDungeonLeaderboard(u, difficulty); ds.runs++;
      run = { gameId: await reserveGameId(), floor: 1, difficulty, hearts: DUNGEON_DIFFICULTIES[difficulty].hearts + Math.ceil(u.gear.helmet / 2), relics: [], choices: [], doors: [], shop: false, loot: 0, assisted: false, officialSnapshot, accountSnapshot: structuredClone(u), clubPointsCounted: {}, cellsOpened: 0 };
      runs.set(u.id, run); enterRoom(u, run, "cavern"); sendMe(u);
    }
    games.set(u.id, run.game); sendGame(u.id);
  },
  relic(u, msg) {
    const run = runs.get(u.id); if (!run || !run.choices.some((c) => c.id === msg.id)) return;
    if (msg.id === "heart") run.hearts++; else if (msg.id === "satchel") { u.radar++; touch(u); } else if (msg.id === "aegis") { u.shield += 2; touch(u); } else run.relics.push(msg.id);
    run.choices = []; run.floor++; run.doors = doorsFor(run.floor); games.set(u.id, run.game); sendGame(u.id); sendMe(u);
  },
  door(u, msg) {
    const run = runs.get(u.id); if (!run || run.shop || !run.doors.includes(msg.id)) return;
    if (msg.id === "merchant") { run.shop = true; run.doors = []; games.set(u.id, run.game); return sendGame(u.id); }
    enterRoom(u, run, msg.id); sendGame(u.id); sendMe(u);
  },
  merchant(u, msg) {
    const run = runs.get(u.id); if (!run || !run.shop) return;
    if (msg.id === "leave") { enterRoom(u, run, "cavern"); sendGame(u.id); return sendMe(u); }
    if (!Object.hasOwn(WARES, msg.id)) return;
    if (!pay(u, { gold: WARES[msg.id].price })) return toast(u.id, "Not enough gold.");
    if (msg.id === "heart") run.hearts++; else u[msg.id]++;
    touch(u); toast(u.id, `Bought ${WARES[msg.id].name}.`); games.set(u.id, run.game); sendGame(u.id); sendMe(u);
  },
  reveal: (u, msg) => move(u, "reveal", msg), flag: (u, msg) => move(u, "flag", msg), chord: (u, msg) => move(u, "chord", msg),
  radar(u) {
    const g = games.get(u.id); if (!g || !["solo", "dungeon"].includes(g.kind) || g.status !== "playing" || u.radar < 1) return;
    const i = safeHidden(g); if (i < 0) return;
    const run = g.kind === "dungeon" ? runs.get(u.id) : null;
    if (run) invalidateDungeonLeaderboard(u, run);
    u.radar--; g.assisted = true; touch(u); applyMove(u, g, "reveal", i); sendMe(u);
  },
  async queue(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    if (!isMode(msg.mode)) return; leaveDuel(u.id); leaveLobby(u.id);
    const other = queue.find((q) => q.mode === msg.mode && sockets.has(q.uid));
    if (other) return await startDuel(other.uid, u.id, msg.mode);
    queue.push({ uid: u.id, mode: msg.mode }); send(u.id, { t: "waiting", text: `Searching for a ${msg.mode} opponent...` });
  },
  async room(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    const name = clean(msg.name, 20).toLowerCase(); if (!name || !isMode(msg.mode)) return; leaveDuel(u.id); leaveLobby(u.id);
    const r = rooms.get(name); if (r && sockets.has(r.host)) return await startDuel(r.host, u.id, r.mode);
    rooms.set(name, { host: u.id, mode: msg.mode }); send(u.id, { t: "waiting", text: `Waiting in room "${name}" for a friend...` });
  },
  leave(u) { leaveLobby(u.id); leaveDuel(u.id); send(u.id, { t: "left" }); },
  async rematch(u) {
    const duel = duels.get(u.id); if (!duel || !duel.over) return; duel.votes.add(u.id);
    if (duel.players.every((p) => duel.votes.has(p) && duels.get(p) === duel && sockets.has(p))) return await startDuel(duel.players[0], duel.players[1], duel.mode);
    sendDuel(duel);
  },
  claim(u, msg) {
    const q = QUESTS.find((x) => x.id === msg.id); if (!q || u.claimed[q.id] === scopeId(q.scope) || (counter(u, q.scope)[q.stat] || 0) < q.goal) return;
    u.claimed[q.id] = scopeId(q.scope); for (const k of ["gold", "gems", "iron", "tokens"]) u[k] += q[k] || 0; touch(u); sendMe(u);
  },
  craft(u, msg) {
    if (!Object.hasOwn(CRAFT, msg.id)) return; const item = CRAFT[msg.id]; if (item.once && u[msg.id]) return;
    if (!pay(u, item.cost)) return toast(u.id, "Not enough materials."); if (item.once) u[msg.id] = true; else u[msg.id]++; touch(u); sendMe(u);
  },
  buy(u, msg) {
    if (!Object.hasOwn(SHOP, msg.id)) return; const item = SHOP[msg.id], s = season(); if (item.season && item.season !== s.key) return;
    const seasonPrefix = { winter: "Frostbound", spring: "Verdant", summer: "Sunlit", autumn: "Amber" }[s.key] || s.name;
    const title = item.value === "season" ? `${seasonPrefix} ${s.id.slice(0, 4)}` : item.value, key = item.value === "season" ? msg.id + ":" + s.id : msg.id;
    if (!u.owned.includes(key)) { if (!pay(u, item.cost)) return toast(u.id, "You can't afford that yet."); u.owned.push(key); }
    if (item.type === "theme") u.theme = msg.id; else u.title = title; touch(u); sendMe(u);
  },
  classic(u) { u.theme = "classic"; u.title = ""; u.textFont = "default"; touch(u); sendMe(u); },
  clubs(u) { send(u.id, { t: "clubs", list: Object.values(db.clubs).map((c) => ({ id: c.id, name: c.name, tag: c.tag, size: c.members.length })).slice(0, 100) }); },
  clubCreate(u, msg) {
    const name = clean(msg.name, 24), tag = clean(msg.tag, 4).toUpperCase(); if (u.club) return toast(u.id, "Leave your club first.");
    if (name.length < 3 || !/^[A-Z0-9]{2,4}$/.test(tag)) return toast(u.id, "Name needs 3+ chars, tag 2-4 letters/digits.");
    if (Words.badName(name, hideWords) || Words.badName(tag, hideWords)) return toast(u.id, "That name or tag is not allowed.");
    if (Object.values(db.clubs).some((c) => c.tag === tag || c.name.toLowerCase() === name.toLowerCase())) return toast(u.id, "That name or tag is taken.");
    if (!pay(u, { gold: ECON.clubCost })) return toast(u.id, `Founding a club costs ${ECON.clubCost} gold.`);
    const c = { id: crypto.randomBytes(6).toString("hex"), name, tag, owner: u.id, members: [u.id], season: season().id, points: 0 };
    db.clubs[c.id] = c; u.club = c.id; touch(u); touchClub(c); sendMe(u);
  },
  clubJoin(u, msg) { const c = Object.hasOwn(db.clubs, msg.id) && db.clubs[msg.id]; if (!c || u.club || c.members.length >= 50) return; c.members.push(u.id); u.club = c.id; touch(u); touchClub(c); sendMe(u); },
  clubLeave(u) { const c = db.clubs[u.club]; u.club = ""; touch(u); if (c) { c.members = c.members.filter((id) => id !== u.id); if (c.owner === u.id) c.owner = c.members[0]; if (!c.members.length) delete db.clubs[c.id]; touchClub(c); } sendMe(u); },
  chat(u, msg) {
    if (u.mutedUntil && u.mutedUntil > Date.now()) return toast(u.id, `You are muted for ${Math.ceil((u.mutedUntil - Date.now()) / 60000)} more minute(s).`);
    const text = hideWords(clean(msg.text, 300)), ch = msg.ch === "club" ? u.club : "global";
    if (!text || !ch || Date.now() - (u.lastChat || 0) < 500) return;
    u.lastChat = Date.now();
    const line = { t: "chat", id: chatSeq++, ts: Date.now(), ch: msg.ch === "club" ? "club" : "global", fromId: u.id, from: u.name, title: u.title, avatar: u.avatar, country: u.country, textFont: u.textFont, clubTag: db.clubs[u.club]?.tag || "", isAdmin: u.isAdmin, isMod: !!u.mod, text };
    if (ch === "global") { chatLog.global = [...chatLog.global.slice(-49), line]; for (const id of sockets.keys()) send(id, line); }
    else db.clubs[ch]?.members.forEach((id) => send(id, line));
  },
  friendAdd(u, msg) {
    const target = userById(msg.id);
    if (!target || target.id === u.id) return toast(u.id, "Player not found.");
    if (u.allowFriendRequests === false || (target.blockedUsers || []).includes(u.id) || (u.blockedUsers || []).includes(target.id)) return toast(u.id, "Friend request unavailable.");
    u.friends = Array.from(new Set([...(u.friends || []), target.id]));
    touch(u); sendMe(u); toast(u.id, `Added ${target.name} to friends.`);
  },
  friendRemove(u, msg) {
    u.friends = (u.friends || []).filter((id) => id !== msg.id);
    touch(u); sendMe(u);
  },
  dmHistory(u, msg) {
    const other = userById(msg.withId); if (!other) return;
    const key = [u.id, other.id].sort().join(":");
    send(u.id, { t: "dm_history", withId: other.id, withName: other.name, lines: (dmLog.get(key) || []).slice(-40) });
  },
  dm(u, msg) {
    if (u.mutedUntil && u.mutedUntil > Date.now()) return toast(u.id, "You are muted.");
    const now = Date.now(), lastDM = dmLastSent.get(u.id) || 0;
    if (now - lastDM < 750) return toast(u.id, "Please wait before sending another direct message.");
    const target = userById(msg.toId); if (!target) return toast(u.id, "Player not found.");
    if (target.allowDMs === false || (target.blockedUsers || []).includes(u.id) || (u.blockedUsers || []).includes(target.id)) return toast(u.id, "You cannot message this player.");
    const text = hideWords(clean(msg.text, 300)); if (!text) return;
    dmLastSent.set(u.id, now);
    const key = [u.id, target.id].sort().join(":");
    const line = { id: chatSeq++, ts: Date.now(), fromId: u.id, from: u.name, toId: target.id, to: target.name, textFont: u.textFont, isAdmin: u.isAdmin, isMod: !!u.mod, text };
    const arr = dmLog.get(key) || [];
    arr.push(line);
    dmLog.set(key, arr.slice(-50));
    send(u.id, { t: "dm", line });
    if (target.id !== u.id) send(target.id, { t: "dm", line });
  },
  board(u, msg) { send(u.id, { t: "board", type: String(msg.type), rows: leaderboard(String(msg.type)) }); },

  /* ---------------- ADMIN & MODERATION ---------------- */
  admin_claim(u, msg) {
    const tries = bucket("claim:" + u.id);
    if (tries.n >= 5) return toast(u.id, "Too many attempts. Wait a few minutes.");
    if (!ADMIN_SECRET || !sameHash(sha(String(msg.secret || "").slice(0, 200)), sha(ADMIN_SECRET))) {
      tries.n++;
      if (tries.n === 5) logMod({ name: u.name }, "CLAIM_LOCKED", u.name, "5 wrong admin secrets; claims blocked for 10 minutes");
      return toast(u.id, "Invalid admin secret.");
    }
    tries.n = 0;
    u.isAdmin = true; u.textFont = "neon"; if (!u.title) u.title = "ForgeMaster";
    logMod(u, "CLAIM_ADMIN", u.name, "Unlocked via ADMIN_SECRET"); touch(u); sendMe(u); sendAdminState(u); toast(u.id, "Admin privileges activated.");
  },
  updates(u) { send(u.id, { t: "updates", posts: [...db.updates].sort((a, b) => !!b.pin - !!a.pin || b.ts - a.ts) }); },
  admin_save_update(u, msg) {
    const type = msg.type === "rules" ? "rules" : "news"; if (!can(u, type)) return;
    const title = hideWords(clean(msg.title, 80)), text = hideWords(cleanLines(msg.text, 6000)), old = msg.id ? db.updates.find((p) => p.id === Number(msg.id)) : null;
    if (!title || !text) return toast(u.id, "Add a title and some text first.");
    if (msg.id && (!old || !can(u, old.type))) return toast(u.id, "That post no longer exists.");
    if (old) Object.assign(old, { title, text, type, pin: !!msg.pin, edited: Date.now() });
    else {
      db.updates.push({ id: Math.max(0, ...db.updates.map((p) => p.id)) + 1, ts: Date.now(), by: u.name, title, text, type, pin: !!msg.pin });
      // keeps the newest 100; pinned ones stay
      while (db.updates.length > 100) { const i = db.updates.findIndex((p) => !p.pin); db.updates.splice(Math.max(0, i), 1); }
    }
    touchList("updates"); logMod(u, `${old ? "EDIT" : "POST"}_${type.toUpperCase()}`, "ALL", title); send(u.id, { t: "update_saved" });
    for (const id of sockets.keys()) sendLatestUpdate(id, !old && !msg.banner && type === "news" && id !== u.id);
    if (!old && msg.banner) broadcast({ t: "announce", from: u.name, text: title });
    sendAdminState(u); toast(u.id, old ? "Saved." : "Posted.");
  },
  admin_delete_update(u, msg) {
    const i = db.updates.findIndex((p) => p.id === Number(msg.id)); if (i < 0 || !can(u, db.updates[i].type)) return;
    const [gone] = db.updates.splice(i, 1); touchList("updates"); logMod(u, `DELETE_${gone.type.toUpperCase()}`, "ALL", gone.title);
    for (const id of sockets.keys()) sendLatestUpdate(id); sendAdminState(u); toast(u.id, "Deleted.");
  },
  admin_words(u, msg) {
    if (!can(u, "words")) return;
    const list = Words.parse(msg.words); hideWords = Words.makeFilter(list); db.blockedWords = list; touchList("blockedWords");
    logMod(u, "WORD_FILTER", "ALL", `${list.length} added words`); sendAdminState(u); toast(u.id, `Filter saved with ${list.length} word(s) of your own.`);
  },
  admin_state(u) { sendAdminState(u); },
  admin_announce(u, msg) { if (!can(u, "announce")) return; const text = hideWords(clean(msg.text, 240)); if (!text) return; logMod(u, "ANNOUNCE", "ALL", text); broadcast({ t: "announce", from: u.name, text }); sendAdminState(u); },
  admin_clear_chat(u) { if (!can(u, "clear_chat")) return; chatLog.global = []; logMod(u, "CLEAR_CHAT", "global", "Cleared global chat"); broadcast({ t: "chat_clear" }); sendAdminState(u); },
  admin_delete_msg(u, msg) { if (!can(u, "delete_msg")) return; const id = Number(msg.id), by = chatLog.global.find((m) => m.id === id); if (!by) return; chatLog.global = chatLog.global.filter((m) => m.id !== id); logMod(u, "DELETE_MSG", by.from, by.text.slice(0, 120)); broadcast({ t: "chat_delete", id }); sendAdminState(u); },
  admin_toggle_duels(u) { if (!u.isAdmin) return; duelsLocked = !duelsLocked; logMod(u, "TOGGLE_DUELS", "ALL", duelsLocked ? "Locked" : "Unlocked"); broadcast({ t: "toast", text: `Admin ${u.name} ${duelsLocked ? "locked" : "unlocked"} duels.` }); sendAdminState(u); },
  // mod: null takes the role away, otherwise { power: true, ..., maxMute, maxBan }
  admin_set_mod(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    if (target.isAdmin) return toast(u.id, "Admins can already do everything.");
    const before = !!target.mod; target.mod = msg.mod && typeof msg.mod === "object" ? modPowers(msg.mod) : null;
    if (!before && !target.mod) return;
    logMod(u, "MOD_ROLE", target.name, target.mod ? `${MOD_POWERS.filter((k) => target.mod[k]).join(", ") || "no powers"}; mute up to ${target.mod.maxMute}m, ban up to ${target.mod.maxBan}h` : "Removed");
    touch(target); if (sockets.has(target.id)) { sendMe(target); sendAdminState(target); toast(target.id, !target.mod ? "You are no longer a moderator." : before ? "Your moderator powers were changed." : "You are a moderator now. Open the Mod Panel in the menu."); }
    sendAdminState(u); toast(u.id, target.mod ? `${target.name} is a moderator.` : `${target.name} is no longer a moderator.`);
  },
  admin_mod(u, msg) {
    if (!isStaff(u)) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    const act = typeof msg.action === "string" ? msg.action : "";
    if (!u.isAdmin) {
      const need = { mute: "mute", unmute: "mute", kick: "kick", tempban: "tempban", ban: "ban", unban: "unban" }[act];
      if (!need || !can(u, need)) return toast(u.id, "You do not have permission for that.");
      if (target.id === u.id) return toast(u.id, "You cannot do that to yourself.");
      if (act === "mute" && int(msg.minutes, 1, 10080) > u.mod.maxMute) return toast(u.id, `You can mute for up to ${u.mod.maxMute} minutes.`);
      if (act === "tempban" && int(msg.hours, 1, 720) > u.mod.maxBan) return toast(u.id, `You can ban for up to ${u.mod.maxBan} hours.`);
      // a shorter punishment would quietly undo a longer one
      if (act === "tempban" && target.bannedUntil > Date.now() + int(msg.hours, 1, 720) * 3600000) return toast(u.id, "This player is already banned for longer.");
      if (act === "mute" && target.mutedUntil > Date.now() + int(msg.minutes, 1, 10080) * 60000) return toast(u.id, "This player is already muted for longer.");
    }
    // Admins can only act on admins ranked below them (configured ADMIN_USERS > claimed admins > players),
    // and nobody can lock themselves out.
    if (target.id !== u.id && adminRank(target) > 0 && adminRank(u) <= adminRank(target)) return toast(u.id, "You cannot moderate staff of the same or higher rank.");
    if (target.id === u.id && ["mute", "tempban", "ban"].includes(act)) return toast(u.id, "You cannot do that to yourself.");
    if (act === "mute") { const mins = int(msg.minutes, 1, 10080); target.mutedUntil = Date.now() + mins * 60000; toast(target.id, `You were muted for ${mins} minute(s) by ${u.name}.`); logMod(u, "MUTE", target.name, `${mins}m`); }
    else if (act === "unmute") { target.mutedUntil = 0; toast(target.id, `You were unmuted by ${u.name}.`); logMod(u, "UNMUTE", target.name, ""); }
    else if (act === "tempban") { const hrs = int(msg.hours, 1, 720); target.bannedUntil = Date.now() + hrs * 3600000; target.banReason = clean(msg.reason, 120) || "Temp banned by admin"; logMod(u, "TEMPBAN", target.name, `${hrs}h: ${target.banReason}`); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "banned", reason: target.banReason })); ws.close(4003, "Banned"); } }
    else if (act === "ban") { target.bannedUntil = Date.now() + 100 * 365 * 86400000; target.banReason = clean(msg.reason, 120) || "Banned by admin"; logMod(u, "BAN", target.name, target.banReason); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "banned", reason: target.banReason })); ws.close(4003, "Banned"); } }
    else if (act === "unban") { target.bannedUntil = 0; target.banReason = ""; logMod(u, "UNBAN", target.name, ""); }
    else if (act === "kick") { logMod(u, "KICK", target.name, ""); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "toast", text: `Kicked by ${u.name}.` })); ws.close(4002, "Kicked"); } }
    else if (act === "toggle_admin") {
      if (target.id === u.id) return toast(u.id, "You cannot change your own admin role.");
      if (ADMIN_USERS.has(target.name.toLowerCase())) return toast(u.id, "Configured administrators cannot be changed here.");
      target.isAdmin = !target.isAdmin; target.mod = null; logMod(u, "ADMIN_ROLE", target.name, target.isAdmin ? "Promoted" : "Demoted");
      if (sockets.has(target.id)) { sendMe(target); sendAdminState(target); }
    }
    else if (act === "reset_streak") { target.streak = 0; logMod(u, "RESET_STREAK", target.name, ""); }
    else if (act === "reset_elo") { target.elo = 1000; target.peak = Math.max(target.peak || 1000, 1000); logMod(u, "RESET_ELO", target.name, "Current ELO set to 1000; peak retained"); }
    else if (act === "adjust_elo") {
      const delta = int(msg.eloDelta, -1000, 1000);
      if (!delta) return toast(u.id, "Enter an ELO adjustment between -1000 and 1000.");
      const before = target.elo; target.elo = Math.max(0, Math.min(3000, target.elo + delta)); target.peak = Math.max(target.peak || 0, target.elo);
      logMod(u, "ADJUST_ELO", target.name, `${before} -> ${target.elo} (${target.elo - before >= 0 ? "+" : ""}${target.elo - before})`);
    }
    else if (act === "force_logout") {
      target.tokenHash = ""; logMod(u, "REVOKE_SESSION", target.name, "Persistent login token revoked");
      const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "logout" })); ws.uid = null; sockets.delete(target.id); ws.close(4001, "Session revoked"); }
    }
    else if (act === "grant_all_trophies") { target.trophies = TROPHIES.map((t) => t.id); target.ach = ACH.map((a) => a.id); logMod(u, "GRANT_AWARDS", target.name, "All trophies & achievements"); }
    touch(target); if (sockets.has(target.id)) sendMe(target); sendAdminState(u); toast(u.id, `Applied ${act} to ${target.name}.`);
  },
  admin_delete_account(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    if (target.id === u.id) return toast(u.id, "Delete your own account from Settings.");
    if (adminRank(target) > 0 && adminRank(u) <= adminRank(target)) return toast(u.id, "You cannot delete an administrator of the same or higher rank.");
    if (msg.confirm !== target.name) return toast(u.id, "The name did not match. Nothing was deleted.");
    logMod(u, "DELETE_ACCOUNT", target.name, `Level ${target.level}, ${target.won} wins`);
    removeAccount(target); sendAdminState(u); toast(u.id, `Deleted ${target.name}.`);
  },
  // deletes the banned accounts the admin was shown and lets their networks register again
  admin_clear_banned(u, msg) {
    if (!u.isAdmin) return;
    const ids = new Set(Array.isArray(msg.ids) ? msg.ids.slice(0, 5000).map(String) : []);
    const gone = Object.values(db.users).filter((t) => ids.has(t.id) && t.bannedUntil > Date.now() && t.id !== u.id && !(adminRank(t) > 0 && adminRank(u) <= adminRank(t)));
    if (!gone.length) return toast(u.id, "No banned accounts to clear.");
    for (const t of gone) {
      if (t.ipFingerprint && db.regs[t.ipFingerprint]) { db.regs[t.ipFingerprint] = []; regsDirty = true; }
      logMod(u, "CLEAR_BANNED", t.name, `Level ${t.level}, ${t.won} wins, ban: ${t.banReason || "no reason"}`);
      removeAccount(t);
    }
    sendAdminState(u); toast(u.id, `Deleted ${gone.length} banned account(s). Those players can register again.`);
  },
  admin_give(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    const gold = int(msg.gold, -1000000, 1000000), iron = int(msg.iron, -100000, 100000), gems = int(msg.gems, -100000, 100000), tokens = int(msg.tokens, -100000, 100000), xp = int(msg.xp, 0, 1000000);
    target.gold = Math.max(0, target.gold + (msg.gold ? gold : 0)); target.iron = Math.max(0, target.iron + (msg.iron ? iron : 0));
    target.gems = Math.max(0, target.gems + (msg.gems ? gems : 0)); target.tokens = Math.max(0, target.tokens + (msg.tokens ? tokens : 0));
    if (xp > 0) addXP(target, xp);
    if (msg.title !== undefined) target.title = clean(msg.title, 28);
    if (msg.textFont && Object.hasOwn(TEXT_FONTS, msg.textFont)) { target.textFont = msg.textFont; if (!target.grantedFonts.includes(msg.textFont)) target.grantedFonts.push(msg.textFont); }
    touch(target); logMod(u, "GIVE", target.name, `gold=${msg.gold || 0} gems=${msg.gems || 0} title="${target.title}" font=${target.textFont}`);
    if (sockets.has(target.id)) { sendMe(target); toast(target.id, `Admin ${u.name} updated your rewards/title/name font!`); }
    sendAdminState(u); toast(u.id, `Updated ${target.name}.`);
  },
  admin_give_tool(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId);
    const say = (ok, text) => { send(u.id, { t: "tool_given", ok, text }); toast(u.id, text); };
    if (!target) return say(false, "Target user not found.");
    const out = Room.grant(target, { ...msg, tag: hideWords(String(msg.tag || "")) }, u.name); if (out.error) return say(false, out.error);
    const what = `${out.copies} x ${out.rarity} ${out.name}`;
    logMod(u, "GIVE_TOOL", target.name, `${what}, wear ${msg.wear || 0}, serial ${msg.serial || "next"}${msg.bound ? ", bound" : ""}`);
    if (target.id !== u.id) toast(target.id, `Admin ${u.name} gave you ${what}.`);
    sendAdminState(u); say(true, `Gave ${target.name} ${what}. It is on their Tools page.`);
  },
  // back to a new account's progress. Name, password, friends, settings, rank as staff and any ban stay
  admin_reset_account(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    if (target.id === u.id) return toast(u.id, "You cannot reset your own account here.");
    if (adminRank(target) > 0 && adminRank(u) <= adminRank(target)) return toast(u.id, "You cannot reset an administrator of the same or higher rank.");
    if (msg.confirm !== target.name) return toast(u.id, "The name did not match. Nothing was reset.");
    logMod(u, "RESET_ACCOUNT", target.name, `Was level ${target.level}, ${target.won} wins, ${target.gold} gold, ${target.gems} gems`);
    resetAccount(target); sendAdminState(u); toast(u.id, `Reset ${target.name}.`);
  },
  admin_inventory(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    sendInventory(u, target);
  },
  admin_inventory_edit(u, msg) {
    if (!u.isAdmin) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    if (target.id !== u.id && adminRank(target) > 0 && adminRank(u) <= adminRank(target)) return toast(u.id, "You cannot change an administrator of the same or higher rank.");
    const act = String(msg.action); let what;
    if (act === "set") {
      const [kind, key] = String(msg.field).split(":"), n = Number(msg.value);
      const most = kind === "gear" ? GEAR_MAX : 10000000;
      if (msg.value === "" || !Number.isInteger(n) || n < 0 || n > most) return toast(u.id, `Enter a whole number from 0 to ${most}.`);
      if (["gold", "iron", "gems", "tokens", "radar", "shield"].includes(kind) && !key) target[kind] = n;
      else if (kind === "gear" && Object.hasOwn(GEAR, key)) target.gear[key] = n;
      else if (kind === "stone" && Object.hasOwn(Tools.STONES, key)) (target.stones ||= {})[key] = n;
      else return;
      what = `${msg.field} = ${n}`;
    } else if (act === "unown") {
      const key = String(msg.key); if (!target.owned.includes(key)) return;
      target.owned = target.owned.filter((k) => k !== key);
      // stop wearing what was taken away
      const item = SHOP[key.split(":")[0]];
      if (item?.type === "theme" && target.theme === key) target.theme = "classic";
      if (item?.type === "title") target.title = "";
      what = `removed ${key}`;
    } else if (act === "tool") {
      const out = Room.edit(target, { ...msg, tag: hideWords(String(msg.tag || "")) }); if (out.error) return toast(u.id, out.error);
      what = `${msg.remove ? "removed" : "edited"} tool ${out.name}`;
    } else return;
    touch(target); logMod(u, "INVENTORY", target.name, what);
    if (sockets.has(target.id)) { sendMe(target); Room.sendTools(target); }
    sendInventory(u, target); sendAdminState(u); toast(u.id, `${target.name}: ${what}.`);
  },
  // extra powers that only the owner has
  admin_owner(u, msg) {
    if (!u.isAdmin || !u.isOwner) return; const target = userById(msg.targetId); if (!target) return toast(u.id, "Target user not found.");
    if (target.id !== u.id && adminRank(target) > 0 && adminRank(u) <= adminRank(target)) return toast(u.id, "You cannot change an administrator of the same or higher rank.");
    const act = String(msg.action), n = int(msg.amount, 1, 999);
    if (act === "stones") { target.stones ||= {}; for (const k of Object.keys(Tools.STONES)) target.stones[k] = (target.stones[k] || 0) + n; }
    else if (act === "charms") { target.radar += n; target.shield += n; }
    else if (act === "level") { target.level = n; target.xp = 0; }
    else if (act === "gear") { for (const k of Object.keys(GEAR)) target.gear[k] = GEAR_MAX; }
    else if (act === "unlock") {
      target.owned = [...new Set([...target.owned, ...Object.keys(SHOP), ...Object.keys(SHOP).map((k) => `${k}:${season().id}`)])];
      target.grantedFonts = Object.keys(TEXT_FONTS); target.ach = ACH.map((a) => a.id); target.trophies = TROPHIES.map((t) => t.id);
    } else return;
    touch(target); logMod(u, "OWNER", target.name, `${act}${["stones", "charms", "level"].includes(act) ? ` ${n}` : ""}`);
    if (sockets.has(target.id)) sendMe(target); sendAdminState(u); toast(u.id, `Done: ${act} for ${target.name}.`);
  },
  admin_gift_drop(u, msg) {
    if (!u.isAdmin) return;
    const gold = Math.max(0, int(msg.gold, 0, 100000)), gems = Math.max(0, int(msg.gems, 0, 10000)), iron = Math.max(0, int(msg.iron, 0, 10000)), tokens = Math.max(0, int(msg.tokens, 0, 10000));
    const label = clean(msg.label, 60) || "Gift drop";
    if (!gold && !gems && !iron && !tokens) return toast(u.id, "Set at least one resource amount for the drop.");
    let countUsers = 0;
    for (const target of Object.values(db.users)) {
      if (target.bannedUntil && target.bannedUntil > Date.now()) continue;
      target.gold += gold; target.gems += gems; target.iron += iron; target.tokens += tokens; touch(target); countUsers++;
      if (sockets.has(target.id)) { sendMe(target); toast(target.id, `${label}: +${gold}g, +${iron} iron, +${gems} gems, +${tokens} tokens`); }
    }
    logMod(u, "GIFT_DROP", `${countUsers} players`, `${label} (${gold}g/${iron}i/${gems}gm/${tokens}t)`);
    sendAdminState(u); toast(u.id, `Sent gift drop to ${countUsers} players.`);
  },
};

function move(u, type, msg) { const g = games.get(u.id); if (g && Number.isInteger(msg.i) && msg.i >= 0 && msg.i < g.w * g.h) applyMove(u, g, type, msg.i, msg.tap); }

/* ---------------- auth and server ---------------- */
async function reserveGameId() {
  const raw = REDIS_URL ? await redis(["INCR", "ms:game_seq"]) : db.nextGameId++;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Could not reserve a valid run ID");
  return id;
}
/* Login throttling counts failures, not every message. A school or a phone carrier sharing one address can
   log in all day; guessing is what runs out: 60 failures per address and 10 per account+address per 10 minutes. */
const authFailures = new Map();
const AUTH_WINDOW = 10 * 60 * 1000, AUTH_IP_LIMIT = 60, AUTH_ACCOUNT_LIMIT = 10, REGISTER_IP_LIMIT = 10;
const DUMMY_SALT = crypto.randomBytes(16).toString("hex");
function bucket(key, now = Date.now()) {
  let b = authFailures.get(key);
  if (!b || b.reset < now) authFailures.set(key, (b = { n: 0, reset: now + AUTH_WINDOW }));
  return b;
}
function authBlocked(ip, name) {
  const now = Date.now();
  if (authFailures.size > 5000) for (const [key, value] of authFailures) if (value.reset < now) authFailures.delete(key);
  return bucket("ip:" + ip, now).n >= AUTH_IP_LIMIT || (!!name && bucket("acct:" + name.toLowerCase() + "|" + ip, now).n >= AUTH_ACCOUNT_LIMIT);
}
function authFailed(ip, name) { bucket("ip:" + ip).n++; if (name) bucket("acct:" + name.toLowerCase() + "|" + ip).n++; }

function authenticate(ws, msg, ip) {
  const reply = (m) => ws.send(JSON.stringify(m)), fail = (text) => reply({ t: "toast", text });
  const name = clean(msg.name, 16);
  if (authBlocked(ip, msg.t === "resume" ? "" : name)) return fail("Too many failed attempts. Wait a few minutes.");
  let u, token = String(msg.token || "").slice(0, 200);
  if (msg.t === "resume") {
    const [id, secret] = token.split("."); u = userById(id);
    if (!u || !secret || !sameHash(u.tokenHash, sha(secret))) { authFailed(ip, ""); return reply({ t: "logout" }); }
  } else {
    const pass = String(msg.pass || "").slice(0, 100);
    u = Object.values(db.users).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (msg.t === "register") {
      const attempts = bucket("reg:" + ip); attempts.n++;
      if (attempts.n > REGISTER_IP_LIMIT) return fail("Too many registration attempts from this network. Wait a few minutes.");
      if (!/^[A-Za-z0-9_ -]{3,16}$/.test(name)) return fail("Name: 3-16 letters, digits, spaces, _ or -.");
      if (Words.badName(name, hideWords)) return fail("That name is not allowed. Pick another one.");
      if (pass.length < 6) return fail("Password needs at least 6 characters.");
      if (u) return fail("That name is taken.");
      if (!IP_HASH_SECRET) return fail("Registration is temporarily unavailable. Please try again later.");
      if (!ip || ip === "unknown") return fail("Could not verify your network. Please try again.");
      const ipFingerprint = crypto.createHmac("sha256", IP_HASH_SECRET).update(ip).digest("hex");
      const since = Date.now() - REG_WINDOW_MS;
      db.regs[ipFingerprint] = (db.regs[ipFingerprint] || []).filter((t) => t > since);
      const accountsFromNetwork = Math.max(db.regs[ipFingerprint].length,
        Object.values(db.users).filter((account) => account.ipFingerprint === ipFingerprint && account.created > since).length);
      if (accountsFromNetwork >= REG_MAX_ACCOUNTS)
        return fail(`This network has reached its limit of ${REG_MAX_ACCOUNTS} new accounts. Try again later.`);
      // The name check above and this insert run in the same tick (no await in between), so two simultaneous
      // registrations of one name cannot both succeed inside one server process.
      u = newUser(name, pass);
      u.ipFingerprint = ipFingerprint;
      db.regs[ipFingerprint].push(Date.now()); regsDirty = true;
      db.users[u.id] = u;
    } else {
      // Unknown names still pay for one hash so response time does not reveal which accounts exist.
      const ok = u ? sameHash(u.hash, hashPass(pass, u.salt)) : (hashPass(pass, DUMMY_SALT), false);
      if (!ok) { authFailed(ip, name); return fail("Wrong name or password."); }
      authFailures.delete("acct:" + name.toLowerCase() + "|" + ip);
    }
    const secret = crypto.randomBytes(24).toString("hex"); u.tokenHash = sha(secret); token = `${u.id}.${secret}`; touch(u);
  }
  if (u.bannedUntil && u.bannedUntil > Date.now()) return reply({ t: "banned", reason: u.banReason || "Account banned." });
  const old = sockets.get(u.id); if (old && old !== ws) { old.uid = null; old.close(4000, "Logged in elsewhere"); }
  ws.uid = u.id; sockets.set(u.id, ws);
  const notice = refresh(u);
  send(u.id, { t: "auth", token }); sendMe(u);
  sendAdminState(u);
  if (notice) toast(u.id, notice);
  sendLatestUpdate(u.id);
  chatLog.global.forEach((line) => send(u.id, line));
  sendGame(u.id);
  if (duels.has(u.id)) sendDuel(duels.get(u.id));
  award(u); send(u.id, { t: "count", n: sockets.size });
}

/* ---------------- link previews ---------------- */
// Chat apps read a shared link without running the page. They get a small page with the run as a video.
const PREVIEW_BOTS = /bot\b|facebookexternalhit|whatsapp|slack|embed|preview|crawler|spider/i;
const SITE_URL = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
// the site answers on more than one address; a preview points at the one that was shared
const SITE_HOSTS = new Set(["bvforge.online", "bvforge.onrender.com"]);
const previewCache = new Map(); // "id.mp4" -> Buffer
let previewLookups = { until: 0, n: 0 };
// a board that others still have to play must not be shown to anyone
const stillHidden = (r) => (r.event ? r.event.week === weekId() : r.mode === "Daily" && utcDay(r.created) === dayId());
async function previewReplay(id) {
  if (!replayCache.has(id) && !db.games[id]) {
    const now = Date.now(); if (now > previewLookups.until) previewLookups = { until: now + 60000, n: 0 };
    if (++previewLookups.n > 120) return null; // guessing through run numbers must not wear out the database
  }
  const r = await findReplay({}, id);
  return r && r.w > 0 && r.h > 0 && Array.isArray(r.nums) && Array.isArray(r.frames) && r.frames.length ? r : null;
}
async function previewFile(req, res, id, kind) {
  const key = `${id}.${kind}`; let file = previewCache.get(key);
  if (!file) {
    const r = await previewReplay(id);
    if (!r || stillHidden(r)) { res.writeHead(404, { "Cache-Control": "no-store" }); return res.end(); }
    file = Video[kind](r); previewCache.set(key, file);
    let total = 0; for (const f of previewCache.values()) total += f.length;
    for (const [k, f] of previewCache) { if (total <= 40e6 || k === key) break; previewCache.delete(k); total -= f.length; }
  }
  // players ask for the file in pieces
  const head = { "Content-Type": kind === "png" ? "image/png" : "video/mp4", "Cache-Control": "public, max-age=86400", "Accept-Ranges": "bytes", "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""); let from = 0, to = file.length - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) { from = Number(range[1]); if (range[2]) to = Math.min(to, Number(range[2])); } else from = Math.max(0, file.length - Number(range[2]));
    if (from > to) { res.writeHead(416, { ...head, "Content-Range": `bytes */${file.length}` }); return res.end(); }
    head["Content-Range"] = `bytes ${from}-${to}/${file.length}`;
  }
  res.writeHead(head["Content-Range"] ? 206 : 200, { ...head, "Content-Length": to - from + 1 });
  res.end(req.method === "HEAD" ? undefined : file.subarray(from, to + 1));
}
async function previewPage(req, res, id) {
  const r = await previewReplay(id); if (!r) return false;
  const safe = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), host = String(req.headers.host || "").toLowerCase(), site = SITE_HOSTS.has(host) ? `https://${host}` : SITE_URL || `http://${String(req.headers.host || "localhost").replace(/[^\w.:-]/g, "")}`;
  const hidden = stillHidden(r), owner = db.users[r.ownerId], who = owner && !owner.privateProfile ? owner.name : "A player";
  const board = r.event ? "a weekly event board" : r.mode === "puzzle" ? "a puzzle" : r.mode === "Daily" ? "the Daily board" : MODES[r.mode] ? modeName(r.mode) : r.mode === "custom" ? `a ${r.w}x${r.h} board` : r.mode;
  const speed = Math.max(1, (r.time || 0) / Video.MAX_SECONDS), did = r.result === "Won" ? "cleared" : r.result === "Lost" ? "hit a mine on" : "played";
  const title = `${who} ${did} ${board} in ${Number(r.time || 0).toFixed(2)}s${r.fast ? " (not counted)" : speed > 1.05 ? ` (${speed.toFixed(1)}x speed)` : ""}`;
  const text = hidden ? "This board is still being played, so the replay stays hidden for now." : `${r.w}x${r.h}, ${r.m} mines. Watch the full replay on BVForge.`;
  const { width, height } = Video.size(r), v = `${site}/preview/${id}`;
  const tags = [["og:site_name", `BVForge Run #${id}`], ["og:title", title], ["og:description", text], ["og:url", `${site}/game/${id}`],
    ...(hidden ? [["og:type", "website"], ["og:image", `${site}/assets/preview.png`]]
      : [["og:type", "video.other"], ["og:image", `${v}.png`], ["og:image:width", width], ["og:image:height", height], ["og:video", `${v}.mp4`], ["og:video:secure_url", `${v}.mp4`], ["og:video:type", "video/mp4"], ["og:video:width", width], ["og:video:height", height]])];
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${safe(title)}</title><meta name="description" content="${safe(text)}"><meta name="theme-color" content="${r.result === "Lost" ? "#c81e1e" : "#1e8e3e"}">${tags.map(([k, c]) => `<meta property="${k}" content="${safe(c)}">`).join("")}<meta name="twitter:card" content="${hidden ? "summary" : "player"}"></head><body><a href="/game/${id}">${safe(title)}</a></body></html>`);
  return true;
}
const requestHandler = (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (req.url === "/health") return res.end("ok");

  if (req.url === "/manifest.json") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ name: "BVForge", short_name: "BVForge", start_url: "/", display: "standalone", background_color: "#3a6ea5", theme_color: "#3a6ea5" }));
  }
  const routePath = new URL(req.url, "http://localhost").pathname;
  // Explicit allowlist for the two small game sprite sheets.
  if (req.method === "GET" && /^\/client\/(replay|history|polish|numbers|difficulty|analysis|zini|zinicalc|text|emoji|updates|mods|guide|inventory|puzzles|compete|tools|art|sound|fx|keys)\.js$/.test(routePath)) {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(fs.readFileSync(path.join(__dirname, routePath.slice(1))));
  }
  if (req.method === "GET" && /^\/assets\/boards\/(classic|retro|night|treasure|clean|cleandark)(-faces)?\.png$/.test(routePath)) {
    try {
      const image = fs.readFileSync(path.join(__dirname, routePath.slice(1)));
      res.writeHead(200, { "Content-Type": "image/png", "Content-Length": image.length, "Cache-Control": "public, max-age=86400" }); return res.end(image);
    } catch { res.writeHead(404); return res.end(); }
  }
  const failed = (e) => { console.error("preview failed:", redact(e?.message || e)); if (!res.headersSent) res.writeHead(500); res.end(); };
  const clip = /^\/preview\/([1-9]\d{0,11})\.(mp4|png)$/.exec(routePath);
  if (clip && ["GET", "HEAD"].includes(req.method)) return void previewFile(req, res, clip[1], clip[2]).catch(failed);
  if (req.method === "GET" && routePath === "/assets/preview.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400", "Cross-Origin-Resource-Policy": "cross-origin" });
    return res.end(fs.readFileSync(path.join(__dirname, "assets", "preview.png")));
  }
  if (req.method === "GET" && /^\/assets\/sounds\/(win|lose)\.mp3$/.test(routePath)) {
    try {
      const sound = fs.readFileSync(path.join(__dirname, routePath.slice(1)));
      res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": sound.length, "Cache-Control": "public, max-age=86400" }); return res.end(sound);
    } catch { res.writeHead(404); return res.end(); }
  }
  const spriteFiles = { "/assets/tiles.png": "tiles.png", "/assets/smileys.png": "smileys.png" };
  if (req.method === "GET" && spriteFiles[routePath]) {
    const assetPath = path.join(__dirname, "assets", spriteFiles[routePath]);
    try {
      const image = fs.readFileSync(assetPath);
      res.writeHead(200, { "Content-Type": "image/png", "Content-Length": image.length, "Cache-Control": "no-cache" });
      return res.end(image);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Sprite not found");
    }
  }
  if (req.method === "GET" && routePath === "/play/google992d1737a67504a2.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(path.join(__dirname, "google992d1737a67504a2.html"), "utf8"));
  }
const appRoutes = new Set(["/guide","/play","/updates","/rules","/controls","/zini","/puzzles","/puzzles/new","/compete","/tools","/market","/trades","/forge","/progress","/achievements","/trophies","/gear","/crafting","/social","/friends","/leaderboards","/clubs","/customize","/shop","/profile","/settings","/my-profile","/admin","/history"]);
  if (req.url !== "/" && !req.url.startsWith("/?") && req.url !== "/index.html" && !appRoutes.has(routePath) && !(/^\/users\/[a-f0-9]+$/.test(routePath) || /^\/game\/[0-9]+$/.test(routePath))) { res.writeHead(404); return res.end("Not found"); }
  const sendPage = () => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const page = fs.createReadStream(path.join(__dirname, "index.html"));
    page.on("error", () => { if (!res.headersSent) res.writeHead(500); res.end(); });
    page.pipe(res);
  };
  const run = /^\/game\/0*([1-9]\d{0,11})$/.exec(routePath);
  if (run && PREVIEW_BOTS.test(req.headers["user-agent"] || "")) return void previewPage(req, res, run[1]).then((done) => { if (!done) sendPage(); }, failed);
  sendPage();
};
// A malformed URL (for example "GET //") used to throw inside the handler and take the whole server down.
const server = http.createServer((req, res) => {
  try { requestHandler(req, res); }
  catch (e) { console.error("request failed:", redact(e.message)); if (!res.headersSent) res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Bad request"); }
});

const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });
wss.on("connection", (ws, req) => {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin) {
    let originHost = "";
    try { originHost = new URL(origin).host; } catch {}
    if (!host || originHost !== host) { ws.close(1008, "Origin not allowed"); return; }
  }
  const hops = TRUST_PROXY ? String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean) : [];
  const forwarded = hops.length ? (TRUST_PROXY_HOPS ? hops[Math.max(0, hops.length - TRUST_PROXY_HOPS)] : hops[0]) : "";
  const ip = forwarded || req.socket.remoteAddress || "unknown";
  const sameIpConnections = [...wss.clients].filter((client) => client.clientIp === ip).length;
  if (sameIpConnections >= MAX_CONNECTIONS_PER_IP) { ws.close(1008, "Too many connections from this network"); return; }
  ws.clientIp = ip;
  let tokens = 160, last = Date.now(), badMessages = 0, quiet = [0, 0];
  ws.heavy = []; ws.alive = true; ws.on("pong", () => (ws.alive = true)); ws.on("error", () => {});
  // Sockets that never log in are dropped, so they cannot sit on the per-address connection quota.
  const authTimer = setTimeout(() => { if (!ws.uid) ws.close(1008, "Authentication timeout"); }, 5 * 60 * 1000);
  ws.on("close", () => clearTimeout(authTimer));
  ws.on("message", (raw, isBinary) => {
    const now = Date.now(); if (now - last >= 250) quiet = [now, now - last];
    tokens = Math.min(160, tokens + (now - last) / 12); last = now;
    if (--tokens < 0) { if (tokens < -40) ws.close(1008, "Rate limit exceeded"); return; }
    if (isBinary) { if (++badMessages >= 5) ws.close(1008, "Invalid messages"); return; }
    try {
      const msg = JSON.parse(raw);
      if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.t !== "string" || msg.t.length > 40) {
        if (++badMessages >= 5) ws.close(1008, "Invalid messages"); return;
      }
      if (["register", "login", "resume"].includes(msg.t)) return authenticate(ws, msg, ip);
      const u = ws.uid && db.users[ws.uid]; if (!u || !Object.hasOwn(handlers, msg.t)) return;
      // One gate for every admin action, on top of the check inside each handler.
      if (msg.t.startsWith("admin_") && msg.t !== "admin_claim" && !u.isAdmin && !(u.mod && MOD_MESSAGES.has(msg.t))) return;
      if (u.bannedUntil && u.bannedUntil > Date.now()) { ws.close(4003, "Banned"); return; }
      const notice = refresh(u); if (notice) { toast(u.id, notice); sendMe(u); }
      if (["board", "history", "online", "clubs", "game_get", "replay_get", "analyze", "puzzle_check", "puzzle_list", "compete", "guide", "tools", "market", "trade_view", "trade_offer"].includes(msg.t)) {
        ws.heavy = ws.heavy.filter((t) => now - t < 10000);
        if (ws.heavy.length >= 40) return toast(u.id, "Slow down a little and try again.");
        ws.heavy.push(now);
      }
      // when the move arrived, when the browser says it was made, and how long the line was silent just before
      if (["reveal", "flag", "chord"].includes(msg.t)) msg.tap = [now, typeof msg.at === "number" ? msg.at : NaN, now - quiet[0] < 500 ? quiet[1] : 0];
      const result = handlers[msg.t](u, msg);
      if (result && typeof result.then === "function") result.catch((e) => {
        console.error("handler failed:", msg.t, e?.message || e);
        if (ws.uid && sockets.get(ws.uid) === ws) toast(ws.uid, "That action failed because of a server or connection problem. Please try again.");
      });
    } catch (e) {
      // A bug in a handler used to vanish here without a trace. Parse errors are the sender's fault; anything else is logged.
      if (!(e instanceof SyntaxError)) console.error("message handler error:", redact(e?.stack || e));
      if (++badMessages >= 5) ws.close(1008, "Invalid messages");
    }
  });
  ws.on("close", () => {
    const uid = ws.uid; if (!uid || sockets.get(uid) !== ws) return;
    sockets.delete(uid); leaveLobby(uid); setTimeout(() => { if (!sockets.has(uid)) leaveDuel(uid); }, 15000);
  });
});

setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } } }, 30000);
setInterval(broadcastCount, 3000);
setInterval(flush, 15000);
// Boards belonging to players who left long ago, and duel invites nobody answered, are dropped.
const STALE_GAME_MS = 2 * 60 * 60 * 1000;
function sweep(now = Date.now()) {
  let dropped = 0;
  for (const [uid, g] of games) {
    const age = now - (g.started || g.created || now);
    if (!sockets.has(uid) && age > STALE_GAME_MS) { games.delete(uid); runs.delete(uid); dropped++; }
  }
  for (const [id, inv] of invites) if (inv.until < now) invites.delete(id);
  return dropped;
}
setInterval(sweep, 10 * 60 * 1000);
setInterval(settleEvents, 5 * 60 * 1000);

let shuttingDown = false;
async function shutdown(reason, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${reason}: saving before exit`);
  const hardStop = setTimeout(() => { console.error(`shutdown timed out, ${pendingWrites()} records were not saved`); process.exit(1); }, 15000);
  hardStop.unref();
  for (let attempt = 0; attempt < 5 && pendingWrites(); attempt++) {
    while (saving) await new Promise((r) => setTimeout(r, 100));
    await flush();
    if (pendingWrites()) await new Promise((r) => setTimeout(r, 500));
  }
  const left = pendingWrites();
  if (left) console.error(`${left} records could not be saved before exit`);
  process.exit(left ? 1 : code);
}
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => shutdown(sig));
process.on("uncaughtException", (e) => { console.error("uncaught exception:", redact(e?.stack || e)); shutdown("uncaughtException", 1); });
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", redact(e?.stack || e)));

loadDB().then(() => {
  server.listen(PORT, () => console.log(`BVForge on http://localhost:${PORT} (${REDIS_URL ? "Upstash" : "local file"} storage)`));
}).catch((e) => { console.error("Could not load the database:", String(e.message).split(REDIS_TOKEN || "\0").join("***")); process.exit(1); });
