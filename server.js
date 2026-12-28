"use strict";
// BV Forge server
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const ADMIN_USERS = new Set([
  "paidgift",
  ...String(process.env.ADMIN_USERS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
]);
const ADMIN_SECRET = String(process.env.ADMIN_SECRET || "");

/* ---------------- IP protection & Gmail verification ---------------- */
const MAX_ACCOUNTS_PER_IP = Number(process.env.MAX_ACCOUNTS_PER_IP || 2);
const RESEND_API_KEY = String(process.env.RESEND_API_KEY || "");
const EMAIL_FROM = String(process.env.EMAIL_FROM || "BV Forge <onboarding@resend.dev>");
const PUBLIC_URL = String(process.env.PUBLIC_URL || "").replace(/\/+$/, "");

function normalizeGmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  const m = email.match(/^([a-z0-9.+_-]+)@(gmail\.com|googlemail\.com)$/);
  if (!m) return null;
  const local = m[1].split("+")[0].replace(/\./g, "");
  if (local.length < 1) return null;
  return `${local}@gmail.com`;
}

function accountsOnIp(ip) {
  if (!ip) return 0;
  return Object.values(db.users).filter((u) => !u.isGuest && u.createdIp === ip).length;
}

async function sendVerificationEmail(toEmail, name, verifyUrl) {
  if (!RESEND_API_KEY) {
    console.log(`[DEV EMAIL] Verify ${name} (${toEmail}): ${verifyUrl}`);
    return true;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [toEmail],
      subject: "Verify your BV Forge account",
      html: `<p>Hi <b>${name}</b>,</p><p>Click the link below to verify your Gmail and unlock your BV Forge account:</p><p><a href="${verifyUrl}">${verifyUrl}</a></p><p>This link expires in 24 hours.</p>`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  return res.ok;
}

/* ---------------- storage ---------------- */
const db = { users: {}, clubs: {}, modLog: [] };
const dirty = { users: new Set(), clubs: new Set() };
let flushTimer = null, modDirty = false;
const touch = (u) => { dirty.users.add(u.id); scheduleFlush(); };
const touchClub = (c) => { dirty.clubs.add(c.id); scheduleFlush(); };

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 4000);
}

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
    if (!/^https:\/\/\S+$/.test(REDIS_URL) || !REDIS_TOKEN)
      throw new Error("UPSTASH_REDIS_REST_URL must start with https:// and UPSTASH_REDIS_REST_TOKEN must be set");
    for (const table of ["users", "clubs"]) {
      const flat = (await redis(["HGETALL", "ms:" + table])) || [];
      for (let i = 0; i < flat.length; i += 2) db[table][flat[i]] = JSON.parse(flat[i + 1]);
    }
    db.modLog = JSON.parse((await redis(["GET", "ms:modlog"])) || "[]");
    db.market = JSON.parse((await redis(["GET", "ms:market"])) || "{\"listings\":[],\"sales\":[]}");
  } else if (fs.existsSync(DATA_FILE)) {
    Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, "utf8")));
  }
  if (!Array.isArray(db.modLog)) db.modLog = [];
  if (!db.market || !Array.isArray(db.market.listings)) db.market = { listings: [], sales: [] };
  Object.values(db.users).forEach(migrate);
}

let saving = false;
async function flush() {
  if (saving || (!dirty.users.size && !dirty.clubs.size && !modDirty && !marketDirty)) return;
  saving = true;
  const batch = { users: [...dirty.users], clubs: [...dirty.clubs] };
  dirty.users.clear();
  dirty.clubs.clear();
  const saveLog = modDirty, saveMarket = marketDirty;
  modDirty = false; marketDirty = false;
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
      if (saveLog) await redis(["SET", "ms:modlog", JSON.stringify(db.modLog)]);
      if (saveMarket) await redis(["SET", "ms:market", JSON.stringify(db.market)]);
    } else {
      fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify(db));
      fs.renameSync(DATA_FILE + ".tmp", DATA_FILE);
    }
  } catch (e) {
    console.error("save failed, will retry:", e.message);
    for (const t of ["users", "clubs"]) batch[t].forEach((id) => dirty[t].add(id));
    modDirty ||= saveLog; marketDirty ||= saveMarket;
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

const THEMES = {
  classic:   ["Classic",     "#3a6ea5", "#ece9d8", "#c0c0c0", "#ffffff", "#808080", "#111111", "#ffffff", "#0a246a", "#3a6ea5"],
  teal95:    ["Teal 95",     "#008080", "#d4d0c8", "#c0c0c0", "#ffffff", "#7f7f7f", "#111111", "#ffffff", "#000080", "#1084d0"],
  paper:     ["Paper",       "#c8beaa", "#faf6ec", "#e8e0cc", "#ffffff", "#a89a7e", "#2b2418", "#fffdf7", "#5c4d32", "#8f7a55"],
  slate:     ["Slate",       "#495464", "#e8eaed", "#cfd4dc", "#ffffff", "#7d8796", "#1d2229", "#ffffff", "#2f3846", "#5c697d"],
  sage:      ["Sage",        "#536b5d", "#edf2ee", "#d0dcd2", "#ffffff", "#7c9182", "#1c2820", "#f9fcf9", "#375242", "#698774"],
  sand:      ["Sand",        "#b39f84", "#f5efe6", "#dfd3c1", "#ffffff", "#a18e73", "#30271d", "#fcf9f4", "#6e5a42", "#9e8669"],
  linen:     ["Linen",       "#9c9488", "#f4f2ee", "#e0ddd6", "#ffffff", "#9e988d", "#24211c", "#fdfcfa", "#544e45", "#827a6e"],
  mist:      ["Mist",        "#6c7d8c", "#eff3f6", "#d6e0e8", "#ffffff", "#8aa0b2", "#1c2833", "#ffffff", "#3e586e", "#6f8ea8"],
  cream:     ["Cream",       "#c4b59d", "#fdf8ee", "#eadec9", "#ffffff", "#b09d80", "#332a1d", "#fffcf5", "#7a6448", "#a88f6c"],
  pewter:    ["Pewter",      "#5a5e63", "#e2e4e6", "#c6cacf", "#f8f9fa", "#7b8087", "#1a1c1f", "#f5f6f7", "#3a3e42", "#656a70"],
  olive:     ["Olive",       "#4b543b", "#ebede4", "#cfd4be", "#f9faf5", "#7e8566", "#232919", "#fafbf7", "#3d452d", "#6d7854"],
  harbour:   ["Harbour",     "#2f4f66", "#e6eef2", "#c3d5e0", "#f7fbfd", "#69889c", "#142633", "#f8fbfc", "#1e3c52", "#487494"],
  clay:      ["Clay",        "#8c6352", "#f4ece8", "#dfccc4", "#fdf9f7", "#a68273", "#301f19", "#fcf7f5", "#6e4332", "#9e6b56"],
  spruce:    ["Spruce",      "#2c4a3e", "#e5ece9", "#c2d4cc", "#f5faf8", "#658276", "#13241d", "#f6faf8", "#1e3b2f", "#456e5c"],
  parchment: ["Parchment",   "#9e8f75", "#f2ebd9", "#dbcfb2", "#fbf7ec", "#9c8b68", "#2d2415", "#faf5e6", "#5e4c2e", "#8c744c"],
  plum:      ["Muted Plum",  "#4d3849", "#efe9ee", "#d6cad4", "#faf6f9", "#877183", "#241822", "#fbf8fa", "#452d40", "#73506c"],
  forest:    ["Forest",      "#264230", "#e3ece4", "#bdd1bf", "#f2faf2", "#647f67", "#132416", "#ffffff", "#1e4a2b", "#4f805a", { gold: 250 }],
  ocean:     ["Ocean",       "#174059", "#e4f0f5", "#bdd7e3", "#f5fbff", "#5c889e", "#0f2838", "#ffffff", "#134763", "#4082a3", { gold: 300 }],
  dark:      ["Night",       "#181a1d", "#272a2f", "#3e434b", "#5b616b", "#181a1d", "#e8eaed", "#1e2024", "#1f2226", "#3a3f47", { gold: 200 }, true],
  charcoal:  ["Charcoal",    "#141414", "#242424", "#383838", "#545454", "#121212", "#e4e4e4", "#1b1b1b", "#1a1a1a", "#383838", { gold: 200 }, true],
  graphite:  ["Graphite",    "#1c2026", "#2b3038", "#434b57", "#616b7a", "#181b20", "#dce1e8", "#21252b", "#242933", "#434c5e", { gold: 250 }, true],
  dusk:      ["Dusk",        "#232635", "#31364a", "#484f69", "#697294", "#1c1f2b", "#e6e8f0", "#262a3a", "#2b3047", "#50597d", { gold: 300 }, true],
  espresso:  ["Espresso",    "#1f1916", "#2e2622", "#473b35", "#695850", "#1a1412", "#ebe2dc", "#241d19", "#2c221d", "#524139", { gold: 300 }, true],
  matrix:    ["Terminal",    "#060a06", "#0b140b", "#142414", "#2a4f2a", "#040804", "#9be89b", "#070e07", "#0a1c0a", "#1d4a1d", { gems: 10 }, true],
  frost:     ["Frost",       "#2b4c6e", "#e8f2fa", "#c1d8eb", "#ffffff", "#6f92b0", "#102030", "#ffffff", "#1e4b78", "#5e92c2", { tokens: 120 }, false, "winter"],
  blossom:   ["Blossom",     "#8a5a75", "#faedf3", "#e8c5d5", "#ffffff", "#a37089", "#2e1422", "#ffffff", "#803459", "#c97ea0", { tokens: 120 }, false, "spring"],
  beach:     ["Beach",       "#267a85", "#faf2dc", "#e3d1a3", "#fffcf0", "#9c8856", "#2b210e", "#fffdf5", "#196670", "#5aa6ab", { tokens: 120 }, false, "summer"],
  harvest:   ["Harvest",     "#6b442a", "#f5e8d6", "#d6b790", "#fff4e4", "#8c6945", "#29180b", "#fffaf2", "#6e3416", "#b87440", { tokens: 120 }, false, "autumn"],
};
const NIGHT = new Set(Object.entries(THEMES).filter(([, t]) => t[11]).map(([id]) => id));

const BOARD_STYLES = {
  classic:    { name: "Classic Bevel", desc: "Standard raised 3D squares" },
  flat:       { name: "Flat Minimal", desc: "Clean modern borders without bevels" },
  checker:    { name: "Checker Grid", desc: "Subtle alternating squares" },
  rounded:    { name: "Soft Tiles", desc: "Slightly rounded tactile tiles with gap" },
  slate:      { name: "Tactile Slate", desc: "Crisp recessed framing and heavier borders" },
  blueprint:  { name: "Blueprint", desc: "Architectural gridlines on open squares" },
};
const NUM_FONTS = {
  courier:    { name: "Classic Mono", desc: "Courier New monospace" },
  sans:       { name: "Clean Sans", desc: "Bold geometric sans-serif" },
  serif:      { name: "Classic Serif", desc: "Georgia / editorial serif" },
  condensed:  { name: "Condensed", desc: "Compact Impact/Arial Narrow digits" },
  terminal:   { name: "System Code", desc: "Sharp Consolas / Menlo digits" },
  rounded:    { name: "Soft Round", desc: "Trebuchet/Verdana digits" },
};
const NUM_COLORS = {
  classic:    { name: "Classic", desc: "Standard blue/green/red colors" },
  contrast:   { name: "High Contrast", desc: "Sharper distinction for speed" },
  muted:      { name: "Muted Earth", desc: "Low-glare desaturated tones" },
  ocean:      { name: "Cobalt & Teal", desc: "Cool blues, teals, and slate" },
  mono:       { name: "Monochrome", desc: "Ink-only minimalist hierarchy" },
  warm:       { name: "Amber & Rust", desc: "Warm terracotta and charcoal" },
};
const TEXT_FONTS = {
  default:    { name: "Standard", desc: "Default UI font" },
  serif:      { name: "Editorial Serif", desc: "Georgia classic serif" },
  mono:       { name: "Typewriter", desc: "Courier monospace" },
  slab:       { name: "Slab Display", desc: "Bold slab / Rockwell style" },
  condensed:  { name: "Condensed Pro", desc: "Tall narrow headline style" },
  smallcaps:  { name: "Small Caps", desc: "Refined engraved small caps" },
  neon:       { name: "Neon Glow", desc: "Admin/VIP glowing display" },
  gothic:     { name: "Gothic Crest", desc: "Sharp blackletter-inspired" },
  script:     { name: "Royal Script", desc: "Italicized prestige cursive" },
};

const AVATARS = [
  "shield", "compass", "radar", "flag", "rook", "star", "diamond", "anchor",
  "mountain", "wave", "target", "terminal", "monogram_a", "monogram_b", "monogram_c", "monogram_d"
];
const COUNTRIES = [
  "", "RS", "US", "GB", "DE", "FR", "CA", "AU", "BR", "ES", "IT", "NL", "PL", "SE", "NO", "FI", "DK",
  "CZ", "SK", "HR", "SI", "BA", "ME", "MK", "BG", "RO", "HU", "AT", "CH", "BE", "PT", "IE", "UA",
  "RU", "TR", "GR", "JP", "KR", "CN", "IN", "MX", "AR", "CL", "CO", "NZ", "ZA", "EG", "IL", "SG", "PH"
];

const SHOP = {};
for (const [id, t] of Object.entries(THEMES))
  if (t[10]) SHOP[id] = { name: t[0] + " theme", type: "theme", cost: t[10], season: t[12], colors: t.slice(1, 10) };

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

const GEAR = {
  pickaxe: { name: "Pickaxe", icon: "pick", text: "+20% gold per level" },
  gloves:  { name: "Gloves", icon: "gloves", text: "+1 bonus iron on every win per level" },
  amulet:  { name: "Amulet", icon: "amulet", text: "+10% XP per level" },
  helmet:  { name: "Helmet", icon: "helmet", text: "Dungeon: +1 starting heart at levels 1, 3 and 5" },
  lantern: { name: "Lantern", icon: "lantern", text: "Dungeon: 20% chance per level of a free opening on a floor" },
  vest:    { name: "Blast Vest", icon: "vest", text: "Dungeon: 6% chance per level to shrug off a mine" },
};
const GEAR_MAX = 5;
const gearCost = (l) => ({ gold: 100 * (l + 1) * (l + 1), iron: 4 * (l + 1), ...(l >= 2 ? { gems: 3 * l } : {}) });
const goldFor = (u, n) => Math.round(n * (1 + 0.2 * u.gear.pickaxe));
const chance = (p) => crypto.randomInt(100) < p;
const gearScore = (u) => Object.values(u.gear).reduce((a, b) => a + b, 0);

const ACH = [];
const ach = (id, name, text, val, goal, gems, reward = null) =>
  ACH.push({ id, name, text, val, goal, gems, reward });

ach("win1",     "First Steps",    "Win 1 game",             (u) => u.won, 1, 1,          { type: "boardStyle", id: "flat", label: "Flat Minimal board" });
ach("win25",    "Getting Good",   "Win 25 games",           (u) => u.won, 25, 3,         { type: "numFont", id: "sans", label: "Clean Sans numbers" });
ach("win100",   "Century",        "Win 100 games",          (u) => u.won, 100, 8,        { type: "boardStyle", id: "checker", label: "Checker Grid board" });
ach("win500",   "Veteran",        "Win 500 games",          (u) => u.won, 500, 20,       { type: "textFont", id: "slab", label: "Slab Display name font" });
ach("win2000",  "Unstoppable",    "Win 2000 games",         (u) => u.won, 2000, 60,      { type: "textFont", id: "smallcaps", label: "Small Caps name font" });
ach("duel1",    "First Blood",    "Win 1 duel",             (u) => u.duelsWon, 1, 2,     { type: "numColor", id: "contrast", label: "High Contrast numbers" });
ach("duel10",   "Duelist",        "Win 10 duels",           (u) => u.duelsWon, 10, 5,    { type: "boardStyle", id: "rounded", label: "Soft Tiles board" });
ach("duel50",   "Gladiator",      "Win 50 duels",           (u) => u.duelsWon, 50, 15,   { type: "numFont", id: "condensed", label: "Condensed numbers" });
ach("duel250",  "Arena King",     "Win 250 duels",          (u) => u.duelsWon, 250, 50,  { type: "numColor", id: "warm", label: "Amber & Rust numbers" });
ach("streak3",  "Warm Up",        "Win 3 in a row",         (u) => u.bestStreak, 3, 2,   { type: "numColor", id: "muted", label: "Muted Earth numbers" });
ach("streak10", "On Fire",        "Win 10 in a row",        (u) => u.bestStreak, 10, 8,  { type: "numFont", id: "serif", label: "Classic Serif numbers" });
ach("streak25", "Untouchable",    "Win 25 in a row",        (u) => u.bestStreak, 25, 25, { type: "numColor", id: "mono", label: "Monochrome numbers" });
ach("floor5",   "Delver",         "Clear dungeon floor 5",  (u) => u.deepest, 5, 3,      { type: "boardStyle", id: "slate", label: "Tactile Slate board" });
ach("floor10",  "Spelunker",      "Clear dungeon floor 10", (u) => u.deepest, 10, 8,     { type: "numColor", id: "ocean", label: "Cobalt & Teal numbers" });
ach("floor20",  "Abyss Walker",   "Clear dungeon floor 20", (u) => u.deepest, 20, 25,    { type: "boardStyle", id: "blueprint", label: "Blueprint board" });
ach("floor30",  "Core Breaker",   "Clear dungeon floor 30", (u) => u.deepest, 30, 60,    { type: "textFont", id: "condensed", label: "Condensed Pro name font" });
ach("cells1000",   "Digger",      "Open 1,000 squares",     (u) => u.cellsTotal, 1000, 2,   { type: "numFont", id: "rounded", label: "Soft Round numbers" });
ach("cells25000",  "Excavator",   "Open 25,000 squares",    (u) => u.cellsTotal, 25000, 10, { type: "textFont", id: "mono", label: "Typewriter name font" });
ach("cells250000", "Earth Mover", "Open 250,000 squares",   (u) => u.cellsTotal, 250000, 50);
ach("lvl10",    "Level 10",       "Reach level 10",         (u) => u.level, 10, 5,       { type: "textFont", id: "serif", label: "Editorial Serif name font" });
ach("lvl25",    "Level 25",       "Reach level 25",         (u) => u.level, 25, 15,      { type: "numFont", id: "terminal", label: "System Code numbers" });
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
  const out = {
    boardStyle: new Set(["classic"]),
    numFont: new Set(["courier"]),
    numColor: new Set(["classic"]),
    textFont: new Set(["default"]),
  };
  for (const a of ACH) {
    if (a.reward && u.ach.includes(a.id)) out[a.reward.type].add(a.reward.id);
  }
  if (u.isAdmin) {
    Object.keys(TEXT_FONTS).forEach((k) => out.textFont.add(k));
    Object.keys(BOARD_STYLES).forEach((k) => out.boardStyle.add(k));
    Object.keys(NUM_FONTS).forEach((k) => out.numFont.add(k));
    Object.keys(NUM_COLORS).forEach((k) => out.numColor.add(k));
  }
  if (Array.isArray(u.grantedFonts)) u.grantedFonts.forEach((k) => out.textFont.add(k));
  return out;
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
  u.gear = { pickaxe: u.pickaxe ? 5 : 0, gloves: 0, amulet: 0, helmet: 0, lantern: 0, vest: 0, ...u.gear };
  delete u.pickaxe;
  const extra = {
    streak: 0, bestStreak: 0, bestBvs: 0, cellsTotal: 0, ach: [], trophies: [], loginDay: "", loginStreak: 0,
    dailyDone: "", dailyDay: "", dailyTime: 0,
    avatar: "shield", country: "", bio: "", friends: [],
    boardStyle: "classic", numFont: "courier", numColor: "classic", textFont: "default",
    grantedFonts: [], isAdmin: false, isGuest: false, mutedUntil: 0, bannedUntil: 0, banReason: "",
    tutorialDone: [],
    createdIp: "", email: "", canonicalEmail: "", emailVerified: false,
    verifyTokenHash: "", verifyExpires: 0,
  };
  for (const [k, v] of Object.entries(extra)) if (u[k] === undefined) u[k] = v;
  if (ADMIN_USERS.has(String(u.name || "").toLowerCase())) u.isAdmin = true;
  ensureEcon(u);
  return u;
}

const CRAFT = {
  radar: { name: "Radar Charm", text: "Opens one safe square (solo and dungeon only)", cost: { gold: 50, iron: 2 } },
  shield: { name: "Shield Charm", text: "Blocks one mine in the dungeon", cost: { gold: 80, iron: 3 } },
};

function pay(u, cost) {
  if (Object.entries(cost).some(([k, v]) => u[k] < v)) return false;
  for (const [k, v] of Object.entries(cost)) u[k] -= v;
  return true;
}

function newUser(name, pass, ip = "", email = "", canonicalEmail = "") {
  const salt = crypto.randomBytes(16).toString("hex");
  const isFirst = Object.keys(db.users).length === 0;
  const isAdmin = isFirst || ADMIN_USERS.has(name.toLowerCase());
  return migrate({
    id: crypto.randomBytes(8).toString("hex"), name, salt, hash: hashPass(pass, salt), tokenHash: "",
    createdIp: ip, email, canonicalEmail, emailVerified: isAdmin,
    verifyTokenHash: "", verifyExpires: 0,
    elo: 1000, peak: 1000, level: 1, xp: 0, gold: 50, iron: 2, gems: 0, tokens: 0,
    radar: 1, shield: 0, owned: [], theme: "classic", title: isAdmin ? "Host" : "", club: "",
    isAdmin, isGuest: false, textFont: isAdmin ? "neon" : "default",
    season: season().id, counters: {}, claimed: {}, best: {}, seasonBest: {}, deepest: 0, seasonDeepest: 0,
    played: 0, won: 0, duelsWon: 0, duelsLost: 0, created: Date.now(), tutorialDone: [],
  });
}

function newGuest(ip = "") {
  let name;
  do {
    name = `Guest_${crypto.randomInt(1000, 9999)}`;
  } while (Object.values(db.users).some((x) => x.name.toLowerCase() === name.toLowerCase()));
  return migrate({
    id: crypto.randomBytes(8).toString("hex"), name, salt: "", hash: "", tokenHash: "",
    createdIp: ip, email: "", canonicalEmail: "", emailVerified: false,
    verifyTokenHash: "", verifyExpires: 0,
    elo: 1000, peak: 1000, level: 1, xp: 0, gold: 50, iron: 2, gems: 0, tokens: 0,
    radar: 1, shield: 0, owned: [], theme: "classic", title: "Guest", club: "",
    isAdmin: false, isGuest: true, textFont: "default",
    season: season().id, counters: {}, claimed: {}, best: {}, seasonBest: {}, deepest: 0, seasonDeepest: 0,
    played: 0, won: 0, duelsWon: 0, duelsLost: 0, created: Date.now(), tutorialDone: [],
  });
}

const hashPass = (p, salt) => crypto.scryptSync(p, salt, 32).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

function refresh(u) {
  const s = season();
  if (u.season === s.id) return null;
  const tier = rankIndex(u.peak);
  const reward = u.played ? { gold: 100 * (tier + 1), gems: 2 * tier } : { gold: 0, gems: 0 };
  u.gold += reward.gold + u.tokens * 5; u.gems += reward.gems; u.tokens = 0;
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
  while (u.xp >= u.level * 100) { u.xp -= u.level * 100; u.level++; u.gems++; }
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

function estimateZiNi(b, w, h, bv) {
  let chordable = 0;
  for (let i = 0; i < w * h; i++) {
    if (b.mine[i] || !b.num[i]) continue;
    const adjOpen = neighbors(i, w, h).filter((n) => !b.mine[n] && b.num[n] > 0).length;
    if (adjOpen >= 3 && b.num[i] <= 3) chordable++;
  }
  return Math.max(1, bv - Math.floor(chordable * 0.18));
}

const MODES = {
  beginner: { w: 9, h: 9, m: 10, gold: 10, xp: 15, iron: 1 },
  intermediate: { w: 16, h: 16, m: 40, gold: 35, xp: 50, iron: 2 },
  expert: { w: 30, h: 16, m: 99, gold: 100, xp: 150, iron: 4 },
};

const makeGame = (kind, mode, w, h, m) => ({
  kind, mode, w, h, m, board: null, open: new Set(), flags: new Set(),
  started: 0, ended: 0, status: "ready", assisted: false, boom: [], fresh: [],
  clicks: 0, leftClicks: 0, rightClicks: 0, chords: 0,
});

function ensureBoard(g, start) {
  if (g.board) return;
  g.board = generate(g.w, g.h, g.m, start);
  g.started = Date.now(); g.status = "playing";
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

function adminUsersList() {
  return Object.values(db.users).map((u) => ({
    id: u.id, name: u.name, title: u.title, textFont: u.textFont, isAdmin: !!u.isAdmin, isGuest: !!u.isGuest,
    level: u.level, elo: u.elo, streak: u.streak, gold: u.gold, gems: u.gems, iron: u.iron, tokens: u.tokens,
    mutedUntil: u.mutedUntil || 0, bannedUntil: u.bannedUntil || 0, banReason: u.banReason || "",
    online: sockets.has(u.id),
  })).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
}

function sendAdminState(u) {
  if (!u.isAdmin) return;
  send(u.id, { t: "admin_state", users: adminUsersList(), modLog: db.modLog.slice(0, 50), duelsLocked, textFonts: Object.keys(TEXT_FONTS) });
}

function profile(u) {
  const s = season();
  const quests = QUESTS.map((q) => {
    const done = counter(u, q.scope)[q.stat] || 0;
    return { ...q, have: Math.min(done, q.goal), claimed: u.claimed[q.id] === scopeId(q.scope) };
  });
  const club = db.clubs[u.club];
  const unl = unlockedCosmetics(u);
  const freeThemes = Object.entries(THEMES).filter(([, t]) => !t[10]).map(([id, t]) => ({ id, name: t[0], colors: t.slice(1, 10) }));
  const { salt, hash, tokenHash, verifyTokenHash, verifyExpires, counters, claimed, ...pub } = u;
  return {
    t: "me",
    gear: Object.entries(GEAR).map(([id, g]) => ({ id, ...g, level: u.gear[id], cost: u.gear[id] < GEAR_MAX ? gearCost(u.gear[id]) : null })),
    achievements: ACH.map((a) => ({ id: a.id, name: a.name, text: a.text, gems: a.gems, have: Math.min(a.val(u), a.goal), goal: a.goal, done: u.ach.includes(a.id), reward: a.reward })),
    trophies: TROPHIES.map((t) => ({ id: t.id, tier: t.tier, name: t.name, desc: t.desc, done: u.trophies.includes(t.id) })),
    cosmetics: { boardStyle: BOARD_STYLES, numFont: NUM_FONTS, numColor: NUM_COLORS, textFont: TEXT_FONTS },
    unlocked: { boardStyle: [...unl.boardStyle], numFont: [...unl.numFont], numColor: [...unl.numColor], textFont: [...unl.textFont] },
    avatars: AVATARS, countries: COUNTRIES, freeThemes,
    colors: (THEMES[u.theme] || THEMES.classic).slice(1, 10),
    night: NIGHT.has(u.theme),
    canClaimDaily: u.loginDay !== dayId(),
    dailyPlayed: u.dailyDone === dayId(),
    friends: (u.friends || []).map((fid) => db.users[fid]).filter(Boolean).map((f) => ({
      id: f.id, name: f.name, avatar: f.avatar, country: f.country, textFont: f.textFont, isAdmin: f.isAdmin, isGuest: !!f.isGuest,
      rank: rankName(f.elo), level: f.level, online: sockets.has(f.id), doing: doing(f.id),
    })),
    me: { ...pub, rank: rankName(u.elo), xpNeed: u.level * 100 },
    season: s, quests, craft: CRAFT,
    econ: { gemsBag: u.gemsBag, crates: u.crates, tools: u.tools, equippedToolId: u.equippedToolId, gemDefs: GEM_DEFS, seasonalTools: SEASONAL_TOOLS, cratesMeta: CRATES, effects: STRANGE_EFFECTS, gemEst: Object.fromEntries(Object.keys(GEM_DEFS).map((k) => [k, estimateGemPrice(k)])), toolEst: Object.fromEntries(u.tools.map((t) => [t.uid, estimateToolPrice(t)])) },
    shop: Object.fromEntries(Object.entries(SHOP).filter(([, v]) => !v.season || v.season === s.key)),
    club: club && {
      name: club.name, tag: club.tag, owner: club.owner,
      points: club.season === s.id ? club.points : 0,
      members: club.members.map((id) => db.users[id]).filter(Boolean)
        .map((m) => ({ name: m.name, avatar: m.avatar, country: m.country, textFont: m.textFont, isAdmin: m.isAdmin, isGuest: !!m.isGuest, rank: rankName(m.elo), online: sockets.has(m.id) })),
    },
  };
}
const sendMe = (u) => send(u.id, profile(u));

function view(g, run, partial = false) {
  const over = g.status === "won" || g.status === "lost";
  return {
    t: "game", partial, kind: g.kind, mode: g.mode, w: g.w, h: g.h, m: g.m, status: g.status,
    cells: (partial ? g.fresh : [...g.open]).map((i) => [i, g.board.num[i]]),
    flags: partial && !g.boom.length ? null : [...g.flags], boom: g.boom,
    mines: over && g.board ? [...g.board.mine.keys()].filter((i) => g.board.mine[i]) : [],
    elapsed: g.started ? (g.ended || Date.now()) - g.started : 0,
    noGuess: g.board ? g.board.noGuess : true,
    found: g.got ? [...g.got].map((i) => [i, g.loot.get(i)]) : [],
    run: run && {
      floor: run.floor, hearts: run.hearts, relics: run.relics, choices: run.choices, loot: run.loot, banked: run.banked || 0,
      room: { id: run.room, ...ROOMS[run.room] }, goal: run.goal,
      mod: run.mod || DUNGEON_MODS[0],
      skills: run.skills || { scan: 0, defuse: 0, guard: 0 },
      guardActive: !!run.guardActive,
      doors: run.doors.map((id) => ({ id, ...ROOMS[id] })),
      shop: run.shop ? Object.entries(WARES).map(([id, w]) => ({ id, ...w })) : null,
      forge: !!run.forge,
      shrine: !!run.shrine,
    },
  };
}
const sendGame = (uid, partial) => {
  const g = games.get(uid);
  if (g) send(uid, view(g, g.kind === "dungeon" ? runs.get(uid) : null, partial));
};

/* ---------------- dungeon 2.0 ---------------- */
const RELICS = {
  heart: "Heart Container: +1 heart now",
  greed: "Greed Idol: +50% dungeon gold",
  scout: "Scout's Map: one free square opens on each floor",
  calm: "Calm Charm: 10% fewer mines",
  medic: "Field Medic: heal 1 heart every 3rd floor",
  satchel: "Satchel: +1 Radar Charm now",
  clover: "Lucky Clover: 2 extra chests on every floor",
  midas: "Midas Touch: chests give double gold",
  hourglass: "Hourglass: +50% time on timed goals",
  sage: "Sage's Tome: +50% dungeon XP",
  miner: "Ore Cart: +2 iron per floor",
  aegis: "Aegis: +2 Shield Charms now",
  prism: "Gem Prism: +1 gem every 2nd floor",
  toolkit: "Tinkerer's Kit: +1 Defuse charge now",
  compass: "Brass Compass: +1 Scan charge now",
};

const DUNGEON_MODS = [
  { id: "none",       name: "Standard",   text: "Normal hazards and loot.", minesMult: 1,    lootMult: 1,    xpMult: 1 },
  { id: "rich_vein",  name: "Rich Vein",  text: "+40% gold, +10% mines.", minesMult: 1.1,  lootMult: 1.4,  xpMult: 1 },
  { id: "overcharge", name: "Overcharge", text: "+50% XP, +5% mines.",    minesMult: 1.05, lootMult: 1.1,  xpMult: 1.5 },
  { id: "iron_fog",   name: "Iron Fog",   text: "+2 bonus iron, +15% mines.", minesMult: 1.15, lootMult: 1.15, xpMult: 1, bonusIron: 2 },
];

const ROOMS = {
  cavern:   { name: "Cavern",              text: "A normal floor.", mines: 1 },
  vault:    { name: "Treasure Vault",      text: "4 extra chests, a few more mines.", mines: 1.15 },
  den:      { name: "Monster Den",         text: "Many more mines. Double gold and +2 gems.", mines: 1.25 },
  camp:     { name: "Campfire",            text: "+1 heart and a small, easy board. Half gold.", mines: 0.7 },
  merchant: { name: "Merchant",            text: "Buy supplies, then play a normal floor.", mines: 1 },
  forge:    { name: "Runic Forge",         text: "Trade iron for skill charges or shields.", mines: 0.85 },
  shrine:   { name: "Blood Shrine",        text: "Sacrifice 1 heart for +80 gold & +2 gems.", mines: 0.85 },
  golem:    { name: "Boss: Stone Golem",   text: "Extra mines. Win for +3 bonus gems.", mines: 1.2, boss: true },
  clock:    { name: "Boss: Clockwork King",text: "Beat the clock for +5 bonus gems.", mines: 1, boss: true },
  frost:    { name: "Boss: Frost Witch",   text: "Your flags are frozen. Win for +5 bonus gems.", mines: 0.85, boss: true, noFlags: true },
};
const BOSSES = ["golem", "clock", "frost"];
const WARES = {
  heart:  { name: "1 heart",         price: 80 },
  radar:  { name: "1 Radar Charm",   price: 50 },
  shield: { name: "1 Shield Charm",  price: 90 },
  defuse: { name: "1 Defuse charge", price: 70 },
  scan:   { name: "1 Scan charge",   price: 60 },
};
const bossFor = (floor) => BOSSES[(floor / 5 - 1) % BOSSES.length];

function doorsFor(floor) {
  if (floor % 5 === 0) return [bossFor(floor)];
  const pool = ["vault", "den", "camp", "merchant", "forge", "shrine"];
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
    { type: "noradar", text: "Clear without using Radar or Scan" },
  ][crypto.randomInt(3)];
}

function floorGame(run) {
  const f = run.floor, room = ROOMS[run.room], small = run.room === "camp" ? 2 : 0;
  run.mod = f > 1 && chance(60) ? DUNGEON_MODS[1 + crypto.randomInt(DUNGEON_MODS.length - 1)] : DUNGEON_MODS[0];
  const w = Math.min(8 + f, 24) - small, h = Math.min(8 + Math.floor(f * 0.6), 16) - small;
  let density = Math.min(Math.min(0.11 + f * 0.008, 0.22) * room.mines * run.mod.minesMult, 0.25);
  if (run.relics.includes("calm")) density *= 0.9;
  const g = makeGame("dungeon", "dungeon", w, h, Math.floor(w * h * density));
  const extra = (run.room === "vault" ? 4 : 0) + (run.relics.includes("clover") ? 2 : 0);
  g.lootPlan = [...Array(2 + extra).fill("chest")];
  if (chance(35)) g.lootPlan.push("potion");
  if (chance(25)) g.lootPlan.push("gem");
  if (chance(20)) g.lootPlan.push("scroll");
  g.loot = new Map(); g.got = new Set();
  run.goal = goalFor(run, w, h);
  run.guardActive = false;
  return g;
}

function collect(u, run) {
  const g = run.game;
  for (const [i, type] of g.loot) {
    if (g.got.has(i) || !g.open.has(i)) continue;
    g.got.add(i);
    if (type === "chest") {
      const gold = goldFor(u, (8 + run.floor * 3) * (run.relics.includes("midas") ? 2 : 1));
      u.gold += gold; run.loot += gold; toast(u.id, `Chest found: +${gold} gold`);
    } else if (type === "potion") { run.hearts++; toast(u.id, "Potion found: +1 heart"); }
    else if (type === "gem") { u.gems++; toast(u.id, "Gem found: +1 gem"); }
    else { u.radar++; toast(u.id, "Scroll found: +1 Radar Charm"); }
    touch(u);
  }
}

function enterRoom(u, run, room) {
  run.room = room; run.doors = []; run.shop = false; run.forge = false; run.shrine = false;
  if (room === "camp") run.hearts++;
  run.game = floorGame(run); freeOpening(u, run); games.set(u.id, run.game);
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

function endRun(u, run) {
  runs.delete(u.id);
  u.deepest = Math.max(u.deepest, run.floor - 1);
  u.seasonDeepest = Math.max(u.seasonDeepest, run.floor - 1);
  touch(u);
  toast(u.id, `Run over. Floors cleared: ${run.floor - 1}, gold earned: ${run.loot}.`);
}

function floorCleared(u, run) {
  const g = run.game, boss = !!ROOMS[run.room].boss;
  const mod = run.mod || DUNGEON_MODS[0];
  const roomGold = run.room === "den" || boss ? 2 : run.room === "camp" ? 0.5 : 1;
  let gold = goldFor(u, Math.round((10 + run.floor * 5) * (run.relics.includes("greed") ? 1.5 : 1) * roomGold * mod.lootMult));
  const iron = 1 + u.gear.gloves + (run.relics.includes("miner") ? 2 : 0) + (mod.bonusIron || 0);
  let gems = 0;
  if (boss) gems += 3;
  if (run.room === "den") gems += 2;
  if (run.room === "golem") gems += 3;
  const goal = run.goal;
  let note = "";
  if (goal) {
    const took = (Date.now() - g.started) / 1000;
    const met = goal.type === "time" ? took <= goal.secs : goal.type === "safe" ? !g.boom.length : !g.assisted;
    if (met) {
      const bonus = goldFor(u, 10 + run.floor * 4), bonusGems = run.room === "clock" ? 5 : 1;
      gold += bonus; gems += bonusGems;
      note = `Goal met: +${bonus} gold, +${bonusGems} gems (included above)`;
    } else note = "Goal missed this time";
  }
  if (run.room === "frost") gems += 5;
  if (run.relics.includes("prism") && run.floor % 2 === 0) gems++;
  const xp = Math.round((10 + run.floor * 4) * (run.relics.includes("sage") ? 1.5 : 1) * mod.xpMult);
  u.gold += gold; u.iron += iron; u.gems += gems; run.loot += gold;
  addXP(u, xp); count(u, "floors"); clubPoints(u, 1);
  u.deepest = Math.max(u.deepest, run.floor); u.seasonDeepest = Math.max(u.seasonDeepest, run.floor);
  if (run.relics.includes("medic") && run.floor % 3 === 0) run.hearts++;
  if (boss) {
    run.skills.scan++;
    run.skills.defuse++;
    run.skills.guard++;
  }
  const pool = Object.keys(RELICS).filter((k) => ["heart", "satchel", "aegis", "toolkit", "compass"].includes(k) || !run.relics.includes(k));
  const trophies = checkTrophies(u); award(u);
  run.choices = [];
  while (run.choices.length < 3 && pool.length) {
    const k = pool.splice(crypto.randomInt(pool.length), 1)[0];
    run.choices.push({ id: k, text: RELICS[k] });
  }
  const time = Math.max(0.01, (Date.now() - g.started) / 1000), bv = threeBV(g.board, g.w, g.h), zini = estimateZiNi(g.board, g.w, g.h, bv), clicks = Math.max(1, g.clicks);
  send(u.id, {
    t: "win_popup", mode: `Dungeon Floor ${run.floor}${boss ? " (Boss)" : ""}`, note, time: +time.toFixed(2), bv, bvs: +(bv / time).toFixed(2), zini,
    eff: Math.min(100, Math.round((bv / clicks) * 100)), clicks, cps: +(clicks / time).toFixed(2),
    gains: { gold, iron, xp, gems }, streak: u.streak, bestStreak: u.bestStreak, pb: false, assisted: g.assisted, runLoot: run.loot, trophies,
  });
}

/* ---------------- moves ---------------- */
function streak(u, won) { u.streak = won ? u.streak + 1 : 0; u.bestStreak = Math.max(u.bestStreak, u.streak); }

function finishSolo(u, g, won) {
  g.status = won ? "won" : "lost"; g.ended = Date.now(); u.played++;
  const daily = g.kind === "daily", mode = daily ? { gold: 150, xp: 80, iron: 3 } : MODES[g.mode];
  if (mode && !g.assisted) streak(u, won);
  if (won) {
    const time = Math.max(0.01, (g.ended - g.started) / 1000), bv = threeBV(g.board, g.w, g.h), zini = estimateZiNi(g.board, g.w, g.h, bv);
    const speed = +(bv / time).toFixed(2), clicks = Math.max(1, g.clicks), cps = +(clicks / time).toFixed(2), eff = Math.min(100, Math.round((bv / clicks) * 100));
    u.won++;
    let gold = 0, iron = 0, xp = 0, gems = 0, pb = false;
    if (mode) {
      const tBonus = getEquippedToolBonus(u);
      gold = Math.round(goldFor(u, mode.gold) * (1 + tBonus.goldPct / 100));
      iron = mode.iron + u.gear.gloves + tBonus.ironBonus;
      xp = Math.round(mode.xp * (1 + tBonus.xpPct / 100));
      u.gold += gold; u.iron += iron; addXP(u, xp); count(u, "wins");
      if (g.mode !== "beginner") count(u, "hardWins");
      clubPoints(u, g.mode === "expert" ? 5 : g.mode === "beginner" ? 1 : 2);
      if (!g.assisted) {
        u.bestBvs = Math.max(u.bestBvs, speed);
        if (daily) { u.dailyDay = dayId(); u.dailyTime = +time.toFixed(2); u.gems += 2; gems = 2; }
        else {
          if (!u.best[g.mode] || time < u.best[g.mode]) { u.best[g.mode] = +time.toFixed(2); pb = true; }
          if (!u.seasonBest[g.mode] || time < u.seasonBest[g.mode]) u.seasonBest[g.mode] = +time.toFixed(2);
        }
      }
    }
    const trophies = checkTrophies(u);
    send(u.id, {
      t: "win_popup", mode: daily ? "Daily Board" : (g.mode[0].toUpperCase() + g.mode.slice(1)), time: +time.toFixed(2), bv, bvs: speed, zini, eff, clicks, cps,
      gains: { gold, iron, xp, gems }, streak: u.streak, bestStreak: u.bestStreak, pb, assisted: g.assisted, trophies,
    });
  }
  award(u); touch(u);
}

let dailyCache = null;
function dailyBoard() {
  if (dailyCache?.id === dayId()) return dailyCache;
  const id = dayId(), w = 16, h = 16, m = 40, start = 8 * w + 8, safe = new Set([start, ...neighbors(start, w, h)]);
  let board, n = 0;
  const rand = (max) => crypto.createHmac("sha256", REDIS_TOKEN || "local").update(`${id}:${n++}`).digest().readUInt32BE(0) % max;
  for (let tries = 0; tries < 60; tries++) {
    const pool = [...Array(w * h).keys()].filter((i) => !safe.has(i)), mine = new Uint8Array(w * h);
    for (let k = 0; k < m; k++) mine[pool.splice(rand(pool.length), 1)[0]] = 1;
    const num = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) num[i] = neighbors(i, w, h).reduce((a, c) => a + mine[c], 0);
    board = { mine, num, noGuess: solvable({ mine, num }, w, h, start) };
    if (board.noGuess) break;
  }
  return (dailyCache = { id, w, h, m, start, board });
}

function applyMove(u, g, type, i) {
  if (g.status === "won" || g.status === "lost") return;
  const duel = g.kind === "duel" ? duels.get(u.id) : null;
  if (duel && (duel.over || Date.now() < duel.startsAt)) return;
  const run = g.kind === "dungeon" ? runs.get(u.id) : null;
  if (run && (run.choices.length || run.shop || run.forge || run.shrine)) return;

  if (type === "flag") {
    if (run && ROOMS[run.room].noFlags) return;
    if (!g.open.has(i) && !g.boom.includes(i)) { g.flags.has(i) ? g.flags.delete(i) : g.flags.add(i); g.clicks++; g.rightClicks++; }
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
  if (opened && g.mode !== "custom") { count(u, "cells", opened); u.cellsTotal += opened; }
  if (run) collect(u, run);

  if (hit >= 0) {
    g.boom.push(hit);
    if (duel) return endDuel(duel, duel.players.find((p) => p !== u.id), `${u.name} hit a mine`);
    if (run) {
      if (run.guardActive) { run.guardActive = false; toast(u.id, "Guard stance absorbed the mine!"); }
      else if (chance(6 * u.gear.vest)) toast(u.id, "Your Blast Vest absorbed the blast!");
      else if (u.shield > 0) { u.shield--; toast(u.id, "Shield Charm absorbed the blast."); }
      else run.hearts--;
      g.flags.add(hit); touch(u);
      if (run.hearts <= 0) { g.status = "lost"; endRun(u, run); }
      else if (cleared(g)) { g.status = "won"; floorCleared(u, run); }
      send(u.id, view(g, run)); return sendMe(u);
    }
    finishSolo(u, g, false);
  } else if (cleared(g)) {
    if (duel) return endDuel(duel, u.id, `${u.name} cleared the board`);
    if (run) { g.status = "won"; g.ended = Date.now(); floorCleared(u, run); }
    else finishSolo(u, g, true);
  }
  if (duel) sendDuel(duel);
  sendGame(u.id, true);
  if (g.status !== "playing") sendMe(u);
}

/* ---------------- duels ---------------- */
function leaveLobby(uid) { queue = queue.filter((q) => q.uid !== uid); for (const [name, r] of rooms) if (r.host === uid) rooms.delete(name); }
function startDuel(a, b, mode) {
  leaveLobby(a); leaveLobby(b);
  const { w, h, m } = MODES[mode], start = Math.floor(h / 2) * w + Math.floor(w / 2), board = generate(w, h, m, start), startsAt = Date.now() + 3000;
  const duel = { players: [a, b], mode, startsAt, over: false, votes: new Set() };
  for (const uid of duel.players) {
    const g = makeGame("duel", mode, w, h, m);
    Object.assign(g, { board, started: startsAt, status: "playing" });
    openCells(g, [start]); games.set(uid, g); duels.set(uid, duel);
    send(uid, { t: "countdown", ms: 3000 }); sendGame(uid);
  }
  sendDuel(duel);
}
function sendDuel(duel, result) {
  const players = duel.players.map((id) => {
    const u = db.users[id], g = games.get(id), total = g.w * g.h - g.m;
    return { id, name: u.name, avatar: u.avatar, country: u.country, textFont: u.textFont, isAdmin: u.isAdmin, isGuest: !!u.isGuest, elo: u.elo, rank: rankName(u.elo), progress: duels.get(id) === duel ? Math.floor((g.open.size / total) * 100) : 0 };
  });
  duel.players.forEach((id) => { if (duels.get(id) === duel) send(id, { t: "duel", players, you: id, over: duel.over, votes: duel.votes.size, result }); });
}
function endDuel(duel, winnerId, reason) {
  if (duel.over) return;
  duel.over = true;
  const w = db.users[winnerId], l = db.users[duel.players.find((p) => p !== winnerId)];
  const key = dayId() + ":" + [w.id, l.id].sort().join(":"), played = pairCount.get(key) || 0;
  pairCount.set(key, played + 1);
  const rated = played < 5; let delta = 0;
  if (rated) {
    delta = Math.max(1, Math.round(32 * (1 - 1 / (1 + 10 ** ((l.elo - w.elo) / 400)))));
    w.elo += delta; l.elo = Math.max(100, l.elo - delta); w.peak = Math.max(w.peak, w.elo);
    const mode = MODES[duel.mode];
    w.gold += goldFor(w, mode.gold * 2); w.iron += mode.iron + w.gear.gloves;
    addXP(w, mode.xp); addXP(l, 10); count(w, "wins"); count(w, "pvpWins"); clubPoints(w, 5);
  }
  w.duelsWon++; l.duelsLost++; w.played++; l.played++;
  award(w); award(l); touch(w); touch(l);
  for (const id of duel.players) {
    if (duels.get(id) !== duel) continue;
    const g = games.get(id); g.status = id === winnerId ? "won" : "lost"; g.ended = Date.now();
    sendGame(id); sendMe(db.users[id]);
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
function leaderboard(type) {
  const sid = season().id, users = Object.values(db.users).filter((u) => !u.bannedUntil || u.bannedUntil < Date.now()), cur = users.filter((u) => u.season === sid);
  const label = (u) => (db.clubs[u.club] ? `[${db.clubs[u.club].tag}] ` : "") + u.name;
  const top = (list, val, asc) => list.filter((u) => val(u) !== undefined && (asc || val(u) > 0)).sort((a, b) => (asc ? val(a) - val(b) : val(b) - val(a))).slice(0, 25)
    .map((u) => ({ id: u.id, name: label(u), avatar: u.avatar, country: u.country, textFont: u.textFont, isAdmin: u.isAdmin, isGuest: !!u.isGuest, value: val(u) }));
  const [scope, mode] = type.split(":");
  if (scope === "rating") return top(cur.filter((u) => u.duelsWon + u.duelsLost > 0), (u) => u.elo);
  if (scope === "season" && MODES[mode]) return top(cur, (u) => u.seasonBest[mode], true);
  if (scope === "alltime" && MODES[mode]) return top(users, (u) => u.best[mode], true);
  if (scope === "daily") return top(users.filter((u) => u.dailyDay === dayId()), (u) => u.dailyTime, true);
  const simple = { dungeon: (u) => (u.season === sid ? u.seasonDeepest : 0), deepest: (u) => u.deepest, wins: (u) => u.won, duels: (u) => u.duelsWon, streak: (u) => u.bestStreak, speed: (u) => u.bestBvs, level: (u) => u.level, gold: (u) => u.gold, gems: (u) => u.gems, cells: (u) => u.cellsTotal, achievements: (u) => u.ach.length, trophies: (u) => u.trophies.length, gear: gearScore };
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
  return g.kind === "dungeon" ? `Dungeon floor ${runs.get(id)?.floor || 1}` : g.kind === "daily" ? "Daily board" : `Sweeping ${g.mode}`;
}
let lastCount = -1;
function broadcastCount() { if (sockets.size === lastCount) return; lastCount = sockets.size; for (const id of sockets.keys()) send(id, { t: "count", n: sockets.size }); }

/* ---------------- messages ---------------- */
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v)) || lo));
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, "").trim().slice(0, n);
function abandon(u) { const g = games.get(u.id); if (g && g.status === "playing" && ["solo", "daily"].includes(g.kind) && g.mode !== "custom") streak(u, false); }


/* ---------------- Gems, Crates, Seasonal Crafting, Strange Tools & Economy ---------------- */
const GEM_DEFS = {
  ruby:     { name: "Ruby Gem",     color: "#e0243a", basePrice: 140, bonusText: "+4% Gold on wins" },
  sapphire: { name: "Sapphire Gem", color: "#1d6fe8", basePrice: 150, bonusText: "+4% XP on wins" },
  topaz:    { name: "Topaz Gem",    color: "#e69c17", basePrice: 165, bonusText: "+1 Iron every 2nd win" },
  amethyst: { name: "Amethyst Gem", color: "#8c3ce6", basePrice: 210, bonusText: "+2% Dungeon loot" },
  opal:     { name: "Opal Gem",     color: "#16b89e", basePrice: 320, bonusText: "+1% Duel Elo bonus (cap)" },
};

const STRANGE_EFFECTS = [
  { id: "frost_edge",   name: "Frost Edge",   mult: 1.35, goldPct: 6,  xpPct: 5,  ironBonus: 0, tier: "Strange" },
  { id: "volt_coil",    name: "Volt Coil",    mult: 1.55, goldPct: 9,  xpPct: 8,  ironBonus: 1, tier: "Strange" },
  { id: "solar_core",   name: "Solar Core",   mult: 1.85, goldPct: 12, xpPct: 12, ironBonus: 1, tier: "Unusual" },
  { id: "abyss_aura",   name: "Abyss Aura",   mult: 2.35, goldPct: 16, xpPct: 15, ironBonus: 2, tier: "Mythic" },
  { id: "chrono_flame", name: "Chrono Flame", mult: 3.10, goldPct: 22, xpPct: 20, ironBonus: 2, tier: "Seasonal" },
];

const SEASONAL_TOOLS = {
  winter_pick:  { name: "Frostbite Pickaxe", slot: "pickaxe", seasonKey: "winter", basePrice: 650,  recipe: { gems: { sapphire: 2, opal: 1 }, iron: 8,  gold: 350 } },
  spring_matt:  { name: "Blossom Mattock",   slot: "gloves",  seasonKey: "spring", basePrice: 650,  recipe: { gems: { amethyst: 2, ruby: 1 }, iron: 8,  gold: 350 } },
  summer_铲:    { name: "Solstice Shovel",   slot: "amulet",  seasonKey: "summer", basePrice: 700,  recipe: { gems: { topaz: 2, ruby: 1 },    iron: 10, gold: 400 } },
  autumn_scy:   { name: "Harvest Cleaver",   slot: "vest",    seasonKey: "autumn", basePrice: 750,  recipe: { gems: { ruby: 2, amethyst: 1 }, iron: 10, gold: 450 } },
  forge_hammer: { name: "BV Forge Hammer",   slot: "helmet",  seasonKey: null,     basePrice: 1100, recipe: { gems: { opal: 2, topaz: 2 },     iron: 15, gold: 700 } },
};

const CRATES = {
  supply_crate: {
    name: "Forge Supply Crate",
    keyCost: { gold: 180, iron: 2 },
    basePrice: 220,
    desc: "CS2-style case: Gems, Strange Tools, or Seasonal blueprints.",
    odds: [
      { kind: "gem", gem: "ruby",     weight: 24 },
      { kind: "gem", gem: "sapphire", weight: 22 },
      { kind: "gem", gem: "topaz",    weight: 18 },
      { kind: "gem", gem: "amethyst", weight: 12 },
      { kind: "gem", gem: "opal",     weight: 6 },
      { kind: "tool", template: "forge_hammer", strangeProb: 0.55, weight: 10 },
      { kind: "tool", template: "winter_pick",  strangeProb: 0.75, weight: 8 },
    ],
  },
  strange_case: {
    name: "Strange Case #01",
    keyCost: { gems: 3, gold: 250 },
    basePrice: 680,
    desc: "High chance for Strange/Unusual tools with serial numbers & effects.",
    odds: [
      { kind: "gem", gem: "amethyst", weight: 22 },
      { kind: "gem", gem: "opal",     weight: 18 },
      { kind: "tool", template: "winter_pick",  strangeProb: 0.85, weight: 16 },
      { kind: "tool", template: "spring_matt",  strangeProb: 0.85, weight: 16 },
      { kind: "tool", template: "summer_铲",    strangeProb: 0.90, weight: 14 },
      { kind: "tool", template: "autumn_scy",   strangeProb: 0.90, weight: 14 },
    ],
  },
};

if (!db.market) db.market = { listings: [], sales: [] };
let marketDirty = false;
const touchMarket = () => { marketDirty = true; scheduleFlush(); };

function nextSerial(templateId) {
  const s = season();
  const prefix = `BV-${s.id.slice(2, 4)}${s.key[0].toUpperCase()}-${templateId.slice(0, 3).toUpperCase()}`;
  const rnd = crypto.randomBytes(2).toString("hex").toUpperCase();
  const n = crypto.randomInt(1000, 9999);
  return `${prefix}-${n}${rnd}`;
}

function makeToolInstance(ownerId, templateId, forceStrange = false) {
  const tpl = SEASONAL_TOOLS[templateId] || SEASONAL_TOOLS.forge_hammer;
  const isStrange = forceStrange || chance(45);
  const eff = isStrange ? STRANGE_EFFECTS[crypto.randomInt(STRANGE_EFFECTS.length)] : null;
  return {
    uid: "t_" + crypto.randomBytes(6).toString("hex"),
    templateId,
    name: tpl.name,
    customName: "",
    slot: tpl.slot,
    serial: nextSerial(templateId),
    seasonId: season().id,
    isStrange,
    effect: eff ? eff.id : null,
    effectName: eff ? eff.name : "",
    tier: eff ? eff.tier : "Standard",
    kills: 0,
    ownerId,
    createdAt: Date.now(),
    basePrice: tpl.basePrice,
  };
}

function ensureEcon(u) {
  if (!u.gemsBag || typeof u.gemsBag !== "object") {
    u.gemsBag = { ruby: 1, sapphire: 1, topaz: 0, amethyst: 0, opal: 0 };
  }
  for (const k of Object.keys(GEM_DEFS)) if (typeof u.gemsBag[k] !== "number") u.gemsBag[k] = 0;
  if (!u.crates || typeof u.crates !== "object") {
    u.crates = { supply_crate: 2, strange_case: 0 };
  }
  if (!Array.isArray(u.tools)) u.tools = [];
  if (!u.equippedToolId) u.equippedToolId = null;
  if (!Array.isArray(u.tradeOffers)) u.tradeOffers = [];
}

function estimateGemPrice(gemId) {
  const def = GEM_DEFS[gemId];
  if (!def) return 0;
  const active = db.market.listings.filter((l) => l.itemType === "gem" && l.gemId === gemId);
  const recent = (db.market.sales || []).filter((s) => s.itemType === "gem" && s.gemId === gemId).slice(-12);
  const avgActive = active.length ? active.reduce((a, b) => a + b.price, 0) / active.length : def.basePrice;
  const avgSale = recent.length ? recent.reduce((a, b) => a + b.price, 0) / recent.length : def.basePrice;
  return Math.max(10, Math.round(def.basePrice * 0.25 + avgActive * 0.45 + avgSale * 0.30));
}

function estimateToolPrice(tool) {
  const base = tool.basePrice || 650;
  const eff = STRANGE_EFFECTS.find((e) => e.id === tool.effect);
  const mult = eff ? eff.mult : 1;
  const active = db.market.listings.filter((l) => l.itemType === "tool" && l.templateId === tool.templateId);
  const recent = (db.market.sales || []).filter((s) => s.itemType === "tool" && s.templateId === tool.templateId).slice(-10);
  const avgActive = active.length ? active.reduce((a, b) => a + b.price, 0) / active.length : base * mult;
  const avgSale = recent.length ? recent.reduce((a, b) => a + b.price, 0) / recent.length : base * mult;
  const renameBonus = tool.customName ? 40 : 0;
  return Math.max(50, Math.round(base * mult * 0.35 + avgActive * 0.4 + avgSale * 0.25 + renameBonus));
}

function getEquippedToolBonus(u) {
  ensureEcon(u);
  const t = u.tools.find((x) => x.uid === u.equippedToolId);
  if (!t || !t.effect) return { goldPct: 0, xpPct: 0, ironBonus: 0 };
  const eff = STRANGE_EFFECTS.find((e) => e.id === t.effect);
  return eff ? { goldPct: eff.goldPct, xpPct: eff.xpPct, ironBonus: eff.ironBonus } : { goldPct: 0, xpPct: 0, ironBonus: 0 };
}

function rollCrate(u, crateId) {
  const crate = CRATES[crateId];
  const totalW = crate.odds.reduce((a, b) => a + b.weight, 0);
  let r = crypto.randomInt(totalW);
  let picked = crate.odds[0];
  for (const o of crate.odds) {
    if (r < o.weight) { picked = o; break; }
    r -= o.weight;
  }
  if (picked.kind === "gem") {
    u.gemsBag[picked.gem] = (u.gemsBag[picked.gem] || 0) + 1;
    return { kind: "gem", gemId: picked.gem, name: GEM_DEFS[picked.gem].name, estPrice: estimateGemPrice(picked.gem) };
  }
  const tool = makeToolInstance(u.id, picked.template, Math.random() < picked.strangeProb);
  u.tools.push(tool);
  return { kind: "tool", tool, estPrice: estimateToolPrice(tool) };
}

function sendMarket(uid) {
  const prices = {};
  for (const k of Object.keys(GEM_DEFS)) prices[k] = { base: GEM_DEFS[k].basePrice, est: estimateGemPrice(k) };
  const toolPrices = {};
  for (const [k, v] of Object.entries(SEASONAL_TOOLS)) {
    const sample = { templateId: k, basePrice: v.basePrice, effect: "frost_edge" };
    toolPrices[k] = { base: v.basePrice, est: estimateToolPrice(sample) };
  }
  const listings = db.market.listings.slice(-80).map((l) => ({
    ...l,
    sellerName: db.users[l.sellerId]?.name || "Unknown",
    estPrice: l.itemType === "gem" ? estimateGemPrice(l.gemId) : estimateToolPrice(l.tool || { templateId: l.templateId, basePrice: 650, effect: l.effect }),
  }));
  send(uid, {
    t: "market_state",
    gemDefs: GEM_DEFS,
    seasonalTools: SEASONAL_TOOLS,
    crates: CRATES,
    effects: STRANGE_EFFECTS,
    gemPrices: prices,
    toolPrices,
    listings,
    sales: (db.market.sales || []).slice(-20),
  });
}

const handlers = {
  ping(u) { send(u.id, { t: "pong" }); },
  tutorial_complete(u, msg) {
    const id = clean(msg.id, 24);
    if (!["basics", "patterns", "dungeon", "accounts"].includes(id)) return;
    if (!Array.isArray(u.tutorialDone)) u.tutorialDone = [];
    if (!u.tutorialDone.includes(id)) {
      u.tutorialDone.push(id);
      touch(u);
      sendMe(u);
      toast(u.id, `Tutorial module completed: ${id}`);
    }
  },
  claim_guest(u, msg) {
    if (!u.isGuest) return toast(u.id, "Account is already registered.");
    const name = clean(msg.name, 16), pass = String(msg.pass || "").slice(0, 100);
    if (!/^[A-Za-z0-9_ -]{3,16}$/.test(name)) return toast(u.id, "Name: 3-16 letters, digits, spaces, _ or -.");
    if (pass.length < 6) return toast(u.id, "Password needs at least 6 characters.");
    if (Object.values(db.users).some((x) => x.id !== u.id && x.name.toLowerCase() === name.toLowerCase())) {
      return toast(u.id, "That name is taken.");
    }
    const rawEmail = String(msg.email || "").trim().toLowerCase();
    const canonical = normalizeGmail(rawEmail);
    if (!canonical) return toast(u.id, "Please enter a valid @gmail.com address.");
    if (Object.values(db.users).some((x) => x.id !== u.id && x.canonicalEmail === canonical)) {
      return toast(u.id, "That Gmail is already registered.");
    }
    if (u.createdIp && accountsOnIp(u.createdIp) >= MAX_ACCOUNTS_PER_IP) {
      return toast(u.id, `Account limit reached (${MAX_ACCOUNTS_PER_IP} accounts max per IP).`);
    }
    u.salt = crypto.randomBytes(16).toString("hex");
    u.hash = hashPass(pass, u.salt);
    u.name = name;
    u.email = rawEmail;
    u.canonicalEmail = canonical;
    u.emailVerified = false;
    u.isGuest = false;
    if (u.title === "Guest") u.title = "";
    const vToken = crypto.randomBytes(24).toString("hex");
    u.verifyTokenHash = sha(vToken);
    u.verifyExpires = Date.now() + 24 * 3600000;
    touch(u);
    const baseUrl = PUBLIC_URL || `http://localhost:${PORT}`;
    const verifyUrl = `${baseUrl}/verify?uid=${encodeURIComponent(u.id)}&token=${encodeURIComponent(vToken)}`;
    sendVerificationEmail(rawEmail, name, verifyUrl).catch((e) => console.error("email error:", e));
    toast(u.id, "Guest account claimed! Check your Gmail and click the verification link.");
    sendMe(u);
    broadcastCount();
  },
  solo(u, msg) {
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    const g = MODES[msg.mode] ? makeGame("solo", msg.mode, MODES[msg.mode].w, MODES[msg.mode].h, MODES[msg.mode].m) : makeGame("solo", "custom", int(msg.w, 5, 50), int(msg.h, 5, 40), int(msg.m, 1, int(msg.w, 5, 50) * int(msg.h, 5, 40) - 10));
    games.set(u.id, g); sendGame(u.id);
  },
  daily(u) {
    const d = dailyBoard();
    if (u.dailyDone === d.id) return games.get(u.id)?.kind === "daily" ? sendGame(u.id) : toast(u.id, "You've had today's try. A new board arrives at midnight UTC.");
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    const g = makeGame("daily", "daily", d.w, d.h, d.m); Object.assign(g, { board: d.board, started: Date.now(), status: "playing" });
    openCells(g, [d.start]); games.set(u.id, g); u.dailyDone = d.id; touch(u); sendGame(u.id); sendMe(u);
  },
  login_reward(u) {
    if (u.loginDay === dayId()) return;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    u.loginStreak = u.loginDay === yesterday ? u.loginStreak + 1 : 1; u.loginDay = dayId();
    const gold = 50 + 25 * Math.min(u.loginStreak - 1, 6), gems = u.loginStreak % 7 === 0 ? 5 : 0;
    u.gold += gold; u.gems += gems; u.iron += 2;
    toast(u.id, `Day ${u.loginStreak}: +${gold} gold, +2 iron${gems ? `, +${gems} gems` : ""}`);
    award(u); touch(u); sendMe(u);
  },
  setProfile(u, msg) {
    if (msg.avatar !== undefined && AVATARS.includes(msg.avatar)) u.avatar = msg.avatar;
    if (msg.country !== undefined && COUNTRIES.includes(msg.country)) u.country = msg.country;
    if (msg.bio !== undefined) u.bio = clean(msg.bio, 80);
    touch(u); sendMe(u);
  },
  equip(u, msg) {
    const { kind, id } = msg;
    if (kind === "theme") { if (Object.hasOwn(THEMES, id) && (!THEMES[id][10] || u.owned.includes(id) || u.isAdmin)) { u.theme = id; touch(u); sendMe(u); } return; }
    const unl = unlockedCosmetics(u);
    if (unl[kind] && unl[kind].has(id)) { u[kind] = id; touch(u); sendMe(u); toast(u.id, "Style equipped."); }
    else toast(u.id, "That style is still locked. Unlock its achievement first.");
  },
  upgrade(u, msg) {
    if (!Object.hasOwn(GEAR, msg.id) || u.gear[msg.id] >= GEAR_MAX) return;
    if (!pay(u, gearCost(u.gear[msg.id]))) return toast(u.id, "Not enough materials.");
    u.gear[msg.id]++; award(u); touch(u); sendMe(u);
  },
  online(u) {
    const list = [...sockets.keys()].slice(0, 100).map((id) => db.users[id]).filter(Boolean)
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, country: p.country, textFont: p.textFont, isAdmin: p.isAdmin, isGuest: !!p.isGuest, rank: rankName(p.elo), level: p.level, doing: doing(p.id) }));
    send(u.id, { t: "online", list });
  },
  profile(u, msg) {
    const p = Object.hasOwn(db.users, msg.id) && db.users[msg.id]; if (!p) return;
    send(u.id, { t: "profile", p: { id: p.id, name: p.name, title: p.title, avatar: p.avatar, country: p.country, textFont: p.textFont, isAdmin: p.isAdmin, isGuest: !!p.isGuest, rank: rankName(p.elo), elo: p.elo, level: p.level, won: p.won, played: p.played, duelsWon: p.duelsWon, duelsLost: p.duelsLost, streak: p.streak, bestStreak: p.bestStreak, bestBvs: p.bestBvs, deepest: p.deepest, best: p.best, achievements: p.ach.length, trophies: p.trophies.length, gear: gearScore(p), bio: p.bio || "", isFriend: (u.friends || []).includes(p.id), club: db.clubs[p.club]?.name || "", online: sockets.has(p.id) } });
  },
  challenge(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    if (msg.id === u.id || !sockets.has(msg.id) || !MODES[msg.mode]) return toast(u.id, "That player isn't available.");
    if (duels.has(msg.id) && !duels.get(msg.id).over) return toast(u.id, "They're in a duel right now.");
    invites.set(msg.id, { from: u.id, mode: msg.mode, until: Date.now() + 30000 });
    send(msg.id, { t: "invite", name: u.name, mode: msg.mode }); toast(u.id, "Challenge sent.");
  },
  accept(u) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    const inv = invites.get(u.id); invites.delete(u.id);
    if (!inv || inv.until < Date.now() || !sockets.has(inv.from)) return toast(u.id, "That challenge expired.");
    leaveDuel(u.id); leaveDuel(inv.from); startDuel(inv.from, u.id, inv.mode);
  },
  dungeon(u, msg) {
    abandon(u); if (duels.has(u.id)) leaveDuel(u.id); leaveLobby(u.id);
    let run = runs.get(u.id);
    if (msg.restart && run) { endRun(u, run); run = null; }
    if (!run) {
      run = {
        floor: 1, hearts: 3 + Math.ceil(u.gear.helmet / 2),
        relics: [], choices: [], doors: [], shop: false, forge: false, shrine: false,
        loot: 0, banked: 0, mod: DUNGEON_MODS[0],
        skills: { scan: 1, defuse: 1, guard: 1 }, guardActive: false,
      };
      runs.set(u.id, run);
      enterRoom(u, run, "cavern");
      sendMe(u);
    }
    games.set(u.id, run.game); sendGame(u.id);
  },
  relic(u, msg) {
    const run = runs.get(u.id); if (!run || !run.choices.some((c) => c.id === msg.id)) return;
    if (msg.id === "heart") run.hearts++;
    else if (msg.id === "satchel") { u.radar++; touch(u); }
    else if (msg.id === "aegis") { u.shield += 2; touch(u); }
    else if (msg.id === "toolkit") run.skills.defuse++;
    else if (msg.id === "compass") run.skills.scan++;
    else run.relics.push(msg.id);
    run.choices = []; run.floor++; run.doors = doorsFor(run.floor);
    games.set(u.id, run.game); sendGame(u.id); sendMe(u);
  },
  door(u, msg) {
    const run = runs.get(u.id); if (!run || run.shop || run.forge || run.shrine || !run.doors.includes(msg.id)) return;
    if (msg.id === "merchant") { run.shop = true; run.doors = []; games.set(u.id, run.game); return sendGame(u.id); }
    if (msg.id === "forge") { run.forge = true; run.doors = []; games.set(u.id, run.game); return sendGame(u.id); }
    if (msg.id === "shrine") { run.shrine = true; run.doors = []; games.set(u.id, run.game); return sendGame(u.id); }
    enterRoom(u, run, msg.id); sendGame(u.id); sendMe(u);
  },
  merchant(u, msg) {
    const run = runs.get(u.id); if (!run || !run.shop) return;
    if (msg.id === "leave") { enterRoom(u, run, "cavern"); sendGame(u.id); return sendMe(u); }
    if (!Object.hasOwn(WARES, msg.id)) return;
    if (!pay(u, { gold: WARES[msg.id].price })) return toast(u.id, "Not enough gold.");
    if (msg.id === "heart") run.hearts++;
    else if (msg.id === "defuse") run.skills.defuse++;
    else if (msg.id === "scan") run.skills.scan++;
    else u[msg.id]++;
    touch(u); toast(u.id, `Bought ${WARES[msg.id].name}.`); games.set(u.id, run.game); sendGame(u.id); sendMe(u);
  },
  forge(u, msg) {
    const run = runs.get(u.id); if (!run || !run.forge) return;
    if (msg.id === "leave") { enterRoom(u, run, "forge"); sendGame(u.id); return sendMe(u); }
    if (msg.id === "scan" && pay(u, { iron: 2 })) { run.skills.scan++; toast(u.id, "Forged +1 Scan charge."); }
    else if (msg.id === "defuse" && pay(u, { iron: 2 })) { run.skills.defuse++; toast(u.id, "Forged +1 Defuse charge."); }
    else if (msg.id === "guard" && pay(u, { iron: 2 })) { run.skills.guard++; toast(u.id, "Forged +1 Guard charge."); }
    else if (msg.id === "shield" && pay(u, { iron: 3 })) { u.shield++; toast(u.id, "Forged +1 Shield Charm."); }
    else return toast(u.id, "Not enough iron.");
    touch(u); sendGame(u.id); sendMe(u);
  },
  shrine(u, msg) {
    const run = runs.get(u.id); if (!run || !run.shrine) return;
    if (msg.id === "leave") { enterRoom(u, run, "shrine"); sendGame(u.id); return sendMe(u); }
    if (msg.id === "offer") {
      if (run.hearts <= 1) return toast(u.id, "You need at least 2 hearts to make an offering.");
      run.hearts--;
      const gBonus = goldFor(u, 80);
      u.gold += gBonus; u.gems += 2; run.loot += gBonus;
      touch(u); toast(u.id, `Shrine accepted: -1 heart, +${gBonus} gold, +2 gems.`);
      enterRoom(u, run, "shrine"); sendGame(u.id); sendMe(u);
    }
  },
  skill_scan(u) {
    const run = runs.get(u.id), g = games.get(u.id);
    if (!run || !g || !g.board || g.kind !== "dungeon" || g.status !== "playing" || run.skills.scan < 1) return toast(u.id, "Scan requires an active dungeon board.");
    const i = safeHidden(g); if (i < 0) return;
    run.skills.scan--; g.assisted = true;
    applyMove(u, g, "reveal", i);
    sendMe(u);
  },
  skill_guard(u) {
    const run = runs.get(u.id), g = games.get(u.id);
    if (!run || !g || g.kind !== "dungeon" || g.status !== "playing" || run.skills.guard < 1) return toast(u.id, "No Guard charges left.");
    if (run.guardActive) return toast(u.id, "Guard stance is already active.");
    run.skills.guard--; run.guardActive = true;
    toast(u.id, "Guard stance raised. Next mine hit will be absorbed.");
    sendGame(u.id);
  },
  skill_defuse(u, msg) {
    const run = runs.get(u.id), g = games.get(u.id);
    if (!run || !g || !g.board || g.kind !== "dungeon" || g.status !== "playing" || run.skills.defuse < 1) return toast(u.id, "Defuse requires an active dungeon board and charge.");
    const i = Number(msg.i);
    if (!Number.isInteger(i) || i < 0 || i >= g.w * g.h || g.open.has(i)) return;
    run.skills.defuse--;
    if (g.board.mine[i]) {
      g.board.mine[i] = 0;
      g.flags.delete(i);
      for (const n of neighbors(i, g.w, g.h)) if (g.board.num[n] > 0) g.board.num[n]--;
      g.m = Math.max(0, g.m - 1);
      const gain = goldFor(u, 15 + run.floor * 3);
      u.gold += gain; run.loot += gain;
      toast(u.id, `Defused a mine for +${gain} gold.`);
      if (cleared(g)) { g.status = "won"; g.ended = Date.now(); floorCleared(u, run); }
    } else {
      openCells(g, [i]);
      collect(u, run);
      toast(u.id, "No mine there — square opened safely.");
      if (cleared(g)) { g.status = "won"; g.ended = Date.now(); floorCleared(u, run); }
    }
    touch(u); sendGame(u.id, false); sendMe(u);
  },
  skill_extract(u) {
    const run = runs.get(u.id);
    if (!run || run.choices.length === 0) return toast(u.id, "You can only extract right after clearing a floor.");
    const bonus = Math.round(run.loot * 0.5);
    u.gold += bonus; run.banked += bonus;
    const fl = run.floor;
    runs.delete(u.id); games.delete(u.id);
    u.deepest = Math.max(u.deepest, fl);
    u.seasonDeepest = Math.max(u.seasonDeepest, fl);
    touch(u);
    toast(u.id, `Extracted on floor ${fl}! Banked +${bonus} bonus gold.`);
    send(u.id, { t: "left" }); sendMe(u);
  },
  reveal: (u, msg) => move(u, "reveal", msg), flag: (u, msg) => move(u, "flag", msg), chord: (u, msg) => move(u, "chord", msg),
  radar(u) {
    const g = games.get(u.id); if (!g || g.kind === "duel" || g.kind === "daily" || g.status !== "playing" || u.radar < 1) return;
    const i = safeHidden(g); if (i < 0) return; u.radar--; g.assisted = true; touch(u); applyMove(u, g, "reveal", i); sendMe(u);
  },
  queue(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    if (!MODES[msg.mode]) return; leaveDuel(u.id); leaveLobby(u.id);
    const other = queue.find((q) => q.mode === msg.mode && sockets.has(q.uid));
    if (other) return startDuel(other.uid, u.id, msg.mode);
    queue.push({ uid: u.id, mode: msg.mode }); send(u.id, { t: "waiting", text: `Searching for a ${msg.mode} opponent...` });
  },
  room(u, msg) {
    if (duelsLocked) return toast(u.id, "Duels are currently locked by an admin.");
    const name = clean(msg.name, 20).toLowerCase(); if (!name || !MODES[msg.mode]) return; leaveDuel(u.id); leaveLobby(u.id);
    const r = rooms.get(name); if (r && sockets.has(r.host)) return startDuel(r.host, u.id, r.mode);
    rooms.set(name, { host: u.id, mode: msg.mode }); send(u.id, { t: "waiting", text: `Waiting in room "${name}" for a friend...` });
  },
  leave(u) { leaveLobby(u.id); leaveDuel(u.id); send(u.id, { t: "left" }); },
  rematch(u) {
    const duel = duels.get(u.id); if (!duel || !duel.over) return; duel.votes.add(u.id);
    if (duel.players.every((p) => duel.votes.has(p) && duels.get(p) === duel && sockets.has(p))) return startDuel(duel.players[0], duel.players[1], duel.mode);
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
  classic(u) { u.theme = "classic"; u.title = ""; u.boardStyle = "classic"; u.numFont = "courier"; u.numColor = "classic"; u.textFont = "default"; touch(u); sendMe(u); },
  clubs(u) { send(u.id, { t: "clubs", list: Object.values(db.clubs).map((c) => ({ id: c.id, name: c.name, tag: c.tag, size: c.members.length })).slice(0, 100) }); },
  clubCreate(u, msg) {
    const name = clean(msg.name, 24), tag = clean(msg.tag, 4).toUpperCase(); if (u.club) return toast(u.id, "Leave your club first.");
    if (name.length < 3 || !/^[A-Z0-9]{2,4}$/.test(tag)) return toast(u.id, "Name needs 3+ chars, tag 2-4 letters/digits.");
    if (Object.values(db.clubs).some((c) => c.tag === tag || c.name.toLowerCase() === name.toLowerCase())) return toast(u.id, "That name or tag is taken.");
    if (!pay(u, { gold: 500 })) return toast(u.id, "Founding a club costs 500 gold.");
    const c = { id: crypto.randomBytes(6).toString("hex"), name, tag, owner: u.id, members: [u.id], season: season().id, points: 0 };
    db.clubs[c.id] = c; u.club = c.id; touch(u); touchClub(c); sendMe(u);
  },
  clubJoin(u, msg) { const c = Object.hasOwn(db.clubs, msg.id) && db.clubs[msg.id]; if (!c || u.club || c.members.length >= 50) return; c.members.push(u.id); u.club = c.id; touch(u); touchClub(c); sendMe(u); },
  clubLeave(u) { const c = db.clubs[u.club]; u.club = ""; touch(u); if (c) { c.members = c.members.filter((id) => id !== u.id); if (c.owner === u.id) c.owner = c.members[0]; if (!c.members.length) delete db.clubs[c.id]; touchClub(c); } sendMe(u); },
  chat(u, msg) {
    if (u.mutedUntil && u.mutedUntil > Date.now()) return toast(u.id, `You are muted for ${Math.ceil((u.mutedUntil - Date.now()) / 60000)} more minute(s).`);
    const text = clean(msg.text, 200), ch = msg.ch === "club" ? u.club : "global";
    if (!text || !ch || Date.now() - (u.lastChat || 0) < 500) return;
    u.lastChat = Date.now();
    const line = { t: "chat", id: chatSeq++, ts: Date.now(), ch: msg.ch === "club" ? "club" : "global", from: u.name, title: u.title, avatar: u.avatar, country: u.country, textFont: u.textFont, isAdmin: u.isAdmin, isGuest: !!u.isGuest, text };
    if (ch === "global") { chatLog.global = [...chatLog.global.slice(-49), line]; for (const id of sockets.keys()) send(id, line); }
    else db.clubs[ch]?.members.forEach((id) => send(id, line));
  },
  friendAdd(u, msg) {
    const target = db.users[msg.id];
    if (!target || target.id === u.id) return toast(u.id, "Player not found.");
    u.friends = Array.from(new Set([...(u.friends || []), target.id]));
    touch(u); sendMe(u); toast(u.id, `Added ${target.name} to friends.`);
  },
  friendRemove(u, msg) {
    u.friends = (u.friends || []).filter((id) => id !== msg.id);
    touch(u); sendMe(u);
  },
  dmHistory(u, msg) {
    const other = db.users[msg.withId]; if (!other) return;
    const key = [u.id, other.id].sort().join(":");
    send(u.id, { t: "dm_history", withId: other.id, withName: other.name, lines: (dmLog.get(key) || []).slice(-40) });
  },
  dm(u, msg) {
    if (u.mutedUntil && u.mutedUntil > Date.now()) return toast(u.id, "You are muted.");
    const target = db.users[msg.toId]; if (!target) return toast(u.id, "Player not found.");
    const text = clean(msg.text, 240); if (!text) return;
    const key = [u.id, target.id].sort().join(":");
    const line = { id: chatSeq++, ts: Date.now(), fromId: u.id, from: u.name, toId: target.id, to: target.name, textFont: u.textFont, isAdmin: u.isAdmin, isGuest: !!u.isGuest, text };
    const arr = dmLog.get(key) || [];
    arr.push(line);
    dmLog.set(key, arr.slice(-50));
    send(u.id, { t: "dm", line });
    if (target.id !== u.id) send(target.id, { t: "dm", line });
  },
  board(u, msg) { send(u.id, { t: "board", type: String(msg.type), rows: leaderboard(String(msg.type)) }); },


  market_get(u) { ensureEcon(u); sendMarket(u.id); },
  craft_seasonal_tool(u, msg) {
    ensureEcon(u);
    const tplId = clean(msg.id, 24);
    const tpl = SEASONAL_TOOLS[tplId];
    if (!tpl) return toast(u.id, "Unknown seasonal tool.");
    if (tpl.seasonKey && tpl.seasonKey !== season().key) return toast(u.id, `Only craftable during ${tpl.seasonKey.toUpperCase()} season.`);
    const rec = tpl.recipe;
    if ((u.gold || 0) < (rec.gold || 0) || (u.iron || 0) < (rec.iron || 0)) return toast(u.id, "Not enough gold or iron.");
    for (const [g, amt] of Object.entries(rec.gems || {})) {
      if ((u.gemsBag[g] || 0) < amt) return toast(u.id, `Need ${amt} ${GEM_DEFS[g]?.name || g}.`);
    }
    u.gold -= rec.gold || 0; u.iron -= rec.iron || 0;
    for (const [g, amt] of Object.entries(rec.gems || {})) u.gemsBag[g] -= amt;
    const tool = makeToolInstance(u.id, tplId, !!msg.strange);
    u.tools.push(tool);
    touch(u); sendMe(u); sendMarket(u.id);
    toast(u.id, `Crafted ${tool.name} [${tool.serial}]${tool.isStrange ? ` (${tool.effectName})` : ""}!`);
  },
  rename_tool(u, msg) {
    ensureEcon(u);
    const t = u.tools.find((x) => x.uid === msg.uid);
    if (!t) return toast(u.id, "Tool not found.");
    const name = clean(msg.name, 32);
    if ((u.gold || 0) < 40) return toast(u.id, "Renaming a tool costs 40 gold.");
    u.gold -= 40; t.customName = name;
    touch(u); sendMe(u);
    toast(u.id, name ? `Renamed tool to "${name}".` : "Cleared custom tool name.");
  },
  equip_tool(u, msg) {
    ensureEcon(u);
    const t = u.tools.find((x) => x.uid === msg.uid);
    if (!t) return toast(u.id, "Tool not found.");
    u.equippedToolId = t.uid;
    touch(u); sendMe(u);
    toast(u.id, `Equipped ${t.customName || t.name} [${t.serial}].`);
  },
  buy_crate(u, msg) {
    ensureEcon(u);
    const cId = clean(msg.id, 24), c = CRATES[cId];
    if (!c) return toast(u.id, "Unknown crate.");
    const cost = c.keyCost;
    if ((u.gold || 0) < (cost.gold || 0) || (u.iron || 0) < (cost.iron || 0) || (u.gems || 0) < (cost.gems || 0)) return toast(u.id, "Not enough resources.");
    u.gold -= cost.gold || 0; u.iron -= cost.iron || 0; u.gems -= cost.gems || 0;
    u.crates[cId] = (u.crates[cId] || 0) + 1;
    touch(u); sendMe(u); toast(u.id, `Purchased ${c.name}.`);
  },
  open_crate(u, msg) {
    ensureEcon(u);
    const cId = clean(msg.id, 24);
    if ((u.crates[cId] || 0) < 1) return toast(u.id, "You do not own that crate.");
    u.crates[cId]--;
    const res = rollCrate(u, cId);
    touch(u); sendMe(u);
    send(u.id, { t: "crate_opened", crateId: cId, result: res });
  },
  market_list_gem(u, msg) {
    ensureEcon(u);
    const gemId = clean(msg.gemId, 20), qty = int(msg.qty, 1, 50), price = int(msg.price, 10, 500000);
    if (!GEM_DEFS[gemId] || (u.gemsBag[gemId] || 0) < qty) return toast(u.id, "Not enough gems in bag.");
    u.gemsBag[gemId] -= qty;
    db.market.listings.push({ id: "m_" + crypto.randomBytes(6).toString("hex"), itemType: "gem", gemId, qty, price, sellerId: u.id, createdAt: Date.now() });
    touch(u); touchMarket(); sendMe(u); sendMarket(u.id);
    toast(u.id, `Listed ${qty}x ${GEM_DEFS[gemId].name} for ${price} gold.`);
  },
  market_list_tool(u, msg) {
    ensureEcon(u);
    const idx = u.tools.findIndex((x) => x.uid === msg.uid);
    if (idx < 0) return toast(u.id, "Tool not found.");
    const price = int(msg.price, 50, 1000000);
    const [tool] = u.tools.splice(idx, 1);
    if (u.equippedToolId === tool.uid) u.equippedToolId = null;
    db.market.listings.push({ id: "m_" + crypto.randomBytes(6).toString("hex"), itemType: "tool", templateId: tool.templateId, effect: tool.effect, tool, qty: 1, price, sellerId: u.id, createdAt: Date.now() });
    touch(u); touchMarket(); sendMe(u); sendMarket(u.id);
    toast(u.id, `Listed ${tool.customName || tool.name} [${tool.serial}] for ${price} gold.`);
  },
  market_buy(u, msg) {
    ensureEcon(u);
    const idx = db.market.listings.findIndex((x) => x.id === msg.id);
    if (idx < 0) return toast(u.id, "Listing no longer available.");
    const l = db.market.listings[idx];
    if (l.sellerId === u.id) return toast(u.id, "Cannot buy your own listing.");
    if ((u.gold || 0) < l.price) return toast(u.id, "Not enough gold.");
    u.gold -= l.price;
    const seller = db.users[l.sellerId];
    if (seller) { ensureEcon(seller); const cut = Math.round(l.price * 0.95); seller.gold += cut; touch(seller); toast(seller.id, `Sold listing for ${cut} gold (5% fee).`); }
    if (l.itemType === "gem") u.gemsBag[l.gemId] = (u.gemsBag[l.gemId] || 0) + l.qty;
    else if (l.tool) { l.tool.ownerId = u.id; u.tools.push(l.tool); }
    db.market.sales.push({ itemType: l.itemType, gemId: l.gemId, templateId: l.templateId, qty: l.qty || 1, price: l.price, ts: Date.now() });
    db.market.listings.splice(idx, 1);
    touch(u); touchMarket(); sendMe(u); sendMarket(u.id);
    toast(u.id, "Purchase complete!");
  },
  market_cancel(u, msg) {
    ensureEcon(u);
    const idx = db.market.listings.findIndex((x) => x.id === msg.id && x.sellerId === u.id);
    if (idx < 0) return;
    const [l] = db.market.listings.splice(idx, 1);
    if (l.itemType === "gem") u.gemsBag[l.gemId] = (u.gemsBag[l.gemId] || 0) + l.qty;
    else if (l.tool) { l.tool.ownerId = u.id; u.tools.push(l.tool); }
    touch(u); touchMarket(); sendMe(u); sendMarket(u.id);
    toast(u.id, "Listing cancelled.");
  },
  trade_send(u, msg) {
    ensureEcon(u);
    const target = db.users[msg.toId];
    if (!target || target.id === u.id) return toast(u.id, "Target player not found.");
    ensureEcon(target);
    const tool = u.tools.find((x) => x.uid === msg.toolUid);
    if (!tool) return toast(u.id, "Select a tool.");
    const goldOffer = Math.max(0, int(msg.goldOffer, 0, u.gold));
    target.tradeOffers.push({ id: "tr_" + crypto.randomBytes(6).toString("hex"), fromId: u.id, fromName: u.name, toId: target.id, toName: target.name, toolUid: tool.uid, toolSnap: { ...tool }, goldOffer, createdAt: Date.now() });
    touch(target); sendMe(target); toast(u.id, `Trade sent to ${target.name}.`);
  },
  trade_accept(u, msg) {
    ensureEcon(u);
    const idx = (u.tradeOffers || []).findIndex((o) => o.id === msg.id);
    if (idx < 0) return;
    const offer = u.tradeOffers[idx], sender = db.users[offer.fromId];
    if (!sender) { u.tradeOffers.splice(idx, 1); touch(u); return sendMe(u); }
    ensureEcon(sender);
    const sIdx = sender.tools.findIndex((x) => x.uid === offer.toolUid);
    if (sIdx < 0 || (sender.gold || 0) < offer.goldOffer) { u.tradeOffers.splice(idx, 1); touch(u); sendMe(u); return toast(u.id, "Trade invalid."); }
    const [tool] = sender.tools.splice(sIdx, 1);
    if (sender.equippedToolId === tool.uid) sender.equippedToolId = null;
    sender.gold -= offer.goldOffer; u.gold += offer.goldOffer;
    tool.ownerId = u.id; u.tools.push(tool);
    u.tradeOffers.splice(idx, 1);
    touch(sender); touch(u); sendMe(sender); sendMe(u);
    toast(u.id, `Received ${tool.name} [${tool.serial}]!`);
  },
  trade_decline(u, msg) {
    ensureEcon(u);
    u.tradeOffers = (u.tradeOffers || []).filter((o) => o.id !== msg.id);
    touch(u); sendMe(u);
  },

  /* ---------------- ADMIN & MODERATION ---------------- */
  admin_claim(u, msg) {
    if (!ADMIN_SECRET || String(msg.secret || "") !== ADMIN_SECRET) return toast(u.id, "Invalid admin secret.");
    u.isAdmin = true; u.textFont = "neon"; if (!u.title) u.title = "ForgeMaster";
    logMod(u, "CLAIM_ADMIN", u.name, "Unlocked via ADMIN_SECRET"); touch(u); sendMe(u); sendAdminState(u); toast(u.id, "Admin privileges activated.");
  },
  admin_state(u) { if (u.isAdmin) sendAdminState(u); },
  admin_announce(u, msg) { if (!u.isAdmin) return; const text = clean(msg.text, 240); if (!text) return; logMod(u, "ANNOUNCE", "ALL", text); broadcast({ t: "announce", from: u.name, text }); sendAdminState(u); },
  admin_clear_chat(u) { if (!u.isAdmin) return; chatLog.global = []; logMod(u, "CLEAR_CHAT", "global", "Cleared global chat"); broadcast({ t: "chat_clear" }); sendAdminState(u); },
  admin_delete_msg(u, msg) { if (!u.isAdmin) return; const id = Number(msg.id); chatLog.global = chatLog.global.filter((m) => m.id !== id); logMod(u, "DELETE_MSG", `#${id}`, "Removed chat message"); broadcast({ t: "chat_delete", id }); sendAdminState(u); },
  admin_toggle_duels(u) { if (!u.isAdmin) return; duelsLocked = !duelsLocked; logMod(u, "TOGGLE_DUELS", "ALL", duelsLocked ? "Locked" : "Unlocked"); broadcast({ t: "toast", text: `Admin ${u.name} ${duelsLocked ? "locked" : "unlocked"} duels.` }); sendAdminState(u); },
  admin_mod(u, msg) {
    if (!u.isAdmin) return; const target = db.users[msg.targetId]; if (!target) return toast(u.id, "Target user not found.");
    const act = msg.action;
    if (act === "mute") { const mins = int(msg.minutes, 1, 10080); target.mutedUntil = Date.now() + mins * 60000; toast(target.id, `You were muted for ${mins} minute(s) by ${u.name}.`); logMod(u, "MUTE", target.name, `${mins}m`); }
    else if (act === "unmute") { target.mutedUntil = 0; toast(target.id, `You were unmuted by ${u.name}.`); logMod(u, "UNMUTE", target.name, ""); }
    else if (act === "tempban") { const hrs = int(msg.hours, 1, 720); target.bannedUntil = Date.now() + hrs * 3600000; target.banReason = clean(msg.reason, 120) || "Temp banned by admin"; logMod(u, "TEMPBAN", target.name, `${hrs}h: ${target.banReason}`); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "banned", reason: target.banReason })); ws.close(4003, "Banned"); } }
    else if (act === "ban") { target.bannedUntil = Date.now() + 100 * 365 * 86400000; target.banReason = clean(msg.reason, 120) || "Banned by admin"; logMod(u, "BAN", target.name, target.banReason); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "banned", reason: target.banReason })); ws.close(4003, "Banned"); } }
    else if (act === "unban") { target.bannedUntil = 0; target.banReason = ""; logMod(u, "UNBAN", target.name, ""); }
    else if (act === "kick") { logMod(u, "KICK", target.name, ""); const ws = sockets.get(target.id); if (ws) { ws.send(JSON.stringify({ t: "toast", text: `Kicked by ${u.name}.` })); ws.close(4002, "Kicked"); } }
    else if (act === "toggle_admin") { target.isAdmin = !target.isAdmin; logMod(u, "ADMIN_ROLE", target.name, target.isAdmin ? "Promoted" : "Demoted"); if (sockets.has(target.id)) { sendMe(target); sendAdminState(target); } }
    else if (act === "reset_streak") { target.streak = 0; logMod(u, "RESET_STREAK", target.name, ""); }
    else if (act === "reset_elo") { target.elo = 1000; target.peak = 1000; logMod(u, "RESET_ELO", target.name, "1000"); }
    else if (act === "grant_all_trophies") { target.trophies = TROPHIES.map((t) => t.id); target.ach = ACH.map((a) => a.id); logMod(u, "GRANT_AWARDS", target.name, "All trophies & achievements"); }
    touch(target); if (sockets.has(target.id)) sendMe(target); sendAdminState(u); toast(u.id, `Applied ${act} to ${target.name}.`);
  },
  admin_give(u, msg) {
    if (!u.isAdmin) return; const target = db.users[msg.targetId]; if (!target) return toast(u.id, "Target user not found.");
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

function move(u, type, msg) { const g = games.get(u.id); if (g && Number.isInteger(msg.i) && msg.i >= 0 && msg.i < g.w * g.h) applyMove(u, g, type, msg.i); }

/* ---------------- auth and server ---------------- */
const attempts = new Map();
function limited(ip) { const now = Date.now(); let a = attempts.get(ip); if (!a || a.reset < now) attempts.set(ip, (a = { n: 0, reset: now + 600000 })); return ++a.n > 30; }

function authenticate(ws, msg, ip) {
  let u, token = String(msg.token || "");
  if (msg.t === "resume") {
    const [id, secret] = token.split("."); u = Object.hasOwn(db.users, id) ? db.users[id] : null;
    if (!u || !secret || u.tokenHash !== sha(secret)) return ws.send(JSON.stringify({ t: "logout" }));
  } else if (msg.t === "guest") {
    if (limited(ip)) return ws.send(JSON.stringify({ t: "toast", text: "Too many attempts. Wait a few minutes." }));
    u = newGuest(ip); db.users[u.id] = u;
    const secret = crypto.randomBytes(24).toString("hex"); u.tokenHash = sha(secret); token = `${u.id}.${secret}`; touch(u);
  } else {
    if (limited(ip)) return ws.send(JSON.stringify({ t: "toast", text: "Too many attempts. Wait a few minutes." }));
    const name = clean(msg.name, 16), pass = String(msg.pass || "").slice(0, 100);
    const fail = (text) => ws.send(JSON.stringify({ t: "toast", text }));
    u = Object.values(db.users).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (msg.t === "register") {
      if (!/^[A-Za-z0-9_ -]{3,16}$/.test(name)) return fail("Name: 3-16 letters, digits, spaces, _ or -.");
      if (pass.length < 6) return fail("Password needs at least 6 characters.");
      if (u) return fail("That name is taken.");

      const rawEmail = String(msg.email || "").trim().toLowerCase();
      const canonical = normalizeGmail(rawEmail);
      if (!canonical) return fail("Please use a valid @gmail.com address.");
      if (Object.values(db.users).some((x) => x.canonicalEmail === canonical)) {
        return fail("That Gmail is already registered.");
      }
      if (accountsOnIp(ip) >= MAX_ACCOUNTS_PER_IP) {
        return fail(`Account limit reached (${MAX_ACCOUNTS_PER_IP} accounts max per IP).`);
      }

      u = newUser(name, pass, ip, rawEmail, canonical);
      const vToken = crypto.randomBytes(24).toString("hex");
      u.verifyTokenHash = sha(vToken);
      u.verifyExpires = Date.now() + 24 * 3600000;
      db.users[u.id] = u;
      touch(u);

      const baseUrl = PUBLIC_URL || `http://localhost:${PORT}`;
      const verifyUrl = `${baseUrl}/verify?uid=${encodeURIComponent(u.id)}&token=${encodeURIComponent(vToken)}`;
      sendVerificationEmail(rawEmail, name, verifyUrl).catch((e) => console.error("email error:", e));

      if (!u.emailVerified) {
        return fail("Account created! Check your Gmail and click the verification link before logging in.");
      }
    } else {
      if (!u || u.isGuest || !crypto.timingSafeEqual(Buffer.from(u.hash, "hex"), Buffer.from(hashPass(pass, u.salt), "hex"))) {
        return fail("Wrong name or password.");
      }
      if (!u.emailVerified && u.canonicalEmail) {
        return fail("Please verify your Gmail first (check your inbox/spam folder).");
      }
    }
    const secret = crypto.randomBytes(24).toString("hex"); u.tokenHash = sha(secret); token = `${u.id}.${secret}`; touch(u);
  }
  if (u.bannedUntil && u.bannedUntil > Date.now()) return ws.send(JSON.stringify({ t: "banned", reason: u.banReason || "Account banned." }));
  const old = sockets.get(u.id); if (old && old !== ws) { old.uid = null; old.close(4000, "Logged in elsewhere"); }
  ws.uid = u.id; sockets.set(u.id, ws);
  const notice = refresh(u);
  send(u.id, { t: "auth", token }); sendMe(u);
  if (u.isAdmin) sendAdminState(u);
  if (notice) toast(u.id, notice);
  chatLog.global.forEach((line) => send(u.id, line));
  sendGame(u.id);
  if (duels.has(u.id)) sendDuel(duels.get(u.id));
  award(u); send(u.id, { t: "count", n: sockets.size });
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") return res.end("ok");
  if (req.url === "/manifest.json") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ name: "BV Forge", short_name: "BV Forge", start_url: "/", display: "standalone", background_color: "#3a6ea5", theme_color: "#3a6ea5" }));
  }
  if (req.url.startsWith("/verify?")) {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const uid = url.searchParams.get("uid") || "";
    const vToken = url.searchParams.get("token") || "";
    const u = Object.hasOwn(db.users, uid) ? db.users[uid] : null;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (!u || !vToken || u.verifyTokenHash !== sha(vToken) || u.verifyExpires < Date.now()) {
      return res.end("<h2>Invalid or expired verification link.</h2><p><a href='/'>Return to BV Forge</a></p>");
    }
    u.emailVerified = true;
    u.verifyTokenHash = "";
    u.verifyExpires = 0;
    touch(u);
    return res.end("<h2>Email verified!</h2><p>You can now log in to BV Forge. <a href='/'>Go to game</a></p>");
  }
  if (req.url !== "/" && !req.url.startsWith("/?") && req.url !== "/index.html") { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(path.join(__dirname, "index.html")).pipe(res);
});

const wss = new WebSocketServer({ server, maxPayload: 2048 });
wss.on("connection", (ws, req) => {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").pop().trim();
  let tokens = 160, last = Date.now();
  ws.alive = true; ws.on("pong", () => (ws.alive = true)); ws.on("error", () => {});
  ws.on("message", (raw) => {
    const now = Date.now(); tokens = Math.min(160, tokens + (now - last) / 12); last = now; if (--tokens < 0) return;
    try {
      const msg = JSON.parse(raw);
      if (["register", "login", "resume", "guest"].includes(msg.t)) return authenticate(ws, msg, ip);
      const u = ws.uid && db.users[ws.uid]; if (!u || !Object.hasOwn(handlers, msg.t)) return;
      if (u.bannedUntil && u.bannedUntil > Date.now()) { ws.close(4003, "Banned"); return; }
      const notice = refresh(u); if (notice) { toast(u.id, notice); sendMe(u); }
      handlers[msg.t](u, msg);
    } catch (e) { console.error(e); }
  });
  ws.on("close", () => {
    const uid = ws.uid; if (!uid || sockets.get(uid) !== ws) return;
    sockets.delete(uid); leaveLobby(uid); setTimeout(() => { if (!sockets.has(uid)) leaveDuel(uid); }, 15000);
  });
});

setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } } }, 30000);
setInterval(broadcastCount, 3000);
setInterval(flush, 15000);

for (const sig of ["SIGTERM", "SIGINT"])
  process.on(sig, async () => { while (saving) await new Promise((r) => setTimeout(r, 100)); await flush(); process.exit(0); });

loadDB().then(() => {
  server.listen(PORT, () => console.log(`BV Forge on http://localhost:${PORT} (${REDIS_URL ? "Upstash" : "local file"} storage)`));
}).catch((e) => { console.error("Could not load the database:", String(e.message).split(REDIS_TOKEN || "\0").join("***")); process.exit(1); });
