"use strict";
// Accounts, games, leaderboard, profiles and replays. Each message gets one reply.
const crypto = require("crypto");
const { Game, LEVELS, pack, unpack } = require("./game");
const Difficulty = require("../public/js/difficulty");

const scrypt = (pass, salt) => crypto.scryptSync(pass, salt, 32).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const same = (a, b) => typeof a === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const NAME = /^[A-Za-z0-9_ -]{3,16}$/;
const KEEP = 30, MAX_PER_NETWORK = 3, REG_WINDOW = 30 * 86400000;

async function create(store, { secret = "", clock = Date.now, pool } = {}) {
  const old = await store.all("ms:users");            // read only
  const fresh = await store.all("bv5:users");
  const sessions = await store.all("bv5:sessions");
  const runs = await store.all("bv5:runs");            // summaries; the replay itself is stored apart
  const users = new Map();                             // lower-case name -> account
  for (const u of [...Object.values(old), ...Object.values(fresh)]) if (u?.name && u.hash) users.set(u.name.toLowerCase(), u);
  const byId = new Map([...users.values()].map((u) => [u.id, u]));
  const failures = new Map();

  const banned = (u) => u.bannedUntil && u.bannedUntil > clock();
  async function signIn(u) {
    const key = crypto.randomBytes(24).toString("hex");
    // a few sessions per account, so a phone and a computer can both stay signed in
    sessions[u.id] = [...(sessions[u.id] || []), sha(key)].slice(-5);
    await store.put("bv5:sessions", u.id, sessions[u.id]);
    return { t: "auth", name: u.name, token: `${u.id}.${key}` };
  }
  const error = (text) => ({ t: "error", text });

  const size = (r) => LEVELS[r.level] || { w: r.w, h: r.h, m: r.m };
  const worth = (r) => { const { w, h, m } = size(r); return Difficulty.earned(w, h, m, r.bbbv); };
  const summary = (r) => ({ id: r.id, name: r.name, level: r.level, mode: r.mode, won: r.won, ms: r.ms, bbbv: r.bbbv, at: r.at, ...size(r), worth: worth(r) });
  // the win with the highest difficulty; the faster one when two are equal
  const hardest = (list) => list.filter((r) => r.won && r.ranked).reduce((a, r) => (!a || worth(r) > worth(a) || (worth(r) === worth(a) && r.ms < a.ms) ? r : a), null);
  function board(level, mode) {
    const best = new Map();
    for (const r of Object.values(runs)) {
      if (!r.won || !r.ranked || r.level !== level || r.mode !== mode || !byId.has(r.uid) || banned(byId.get(r.uid))) continue;
      const b = best.get(r.uid);
      if (!b || r.ms < b.ms) best.set(r.uid, r);
    }
    return [...best.values()].sort((a, b) => a.ms - b.ms).slice(0, 100).map(summary);
  }
  function profile(u) {
    const mine = Object.values(runs).filter((r) => r.uid === u.id).sort((a, b) => b.id - a.id);
    const stats = [];
    for (const level of [...Object.keys(LEVELS), "custom"]) for (const mode of ["ng", "g"]) {
      const c = u.counts?.[`${level}.${mode}`] || { played: 0, won: 0 };
      const best = level === "custom" ? null : mine.filter((r) => r.won && r.ranked && r.level === level && r.mode === mode).reduce((a, r) => (!a || r.ms < a.ms ? r : a), null);
      if (c.played) stats.push({ level, mode, played: c.played, won: c.won, best: best && best.ms, run: best && best.id });
    }
    const top = hardest(mine);
    return { t: "profile", name: u.name, joined: u.created || null, stats, hardest: top && summary(top), runs: mine.slice(0, KEEP).map(summary) };
  }
  // win counts for this version are kept apart, so records from earlier versions stay as they were
  const counts = await store.all("bv5:counts");
  for (const [id, c] of Object.entries(counts)) if (byId.has(id)) byId.get(id).counts = c;

  async function finish(game, u) {
    if (!u || !game.board) return null;
    const won = game.state === "won", key = `${game.level}.${game.mode}`;
    u.counts ||= {}; const c = (u.counts[key] ||= { played: 0, won: 0 });
    c.played++; if (won) c.won++;
    await store.put("bv5:counts", u.id, u.counts);
    const id = await store.next("bv5:seq"), bbbv = game.bbbv();
    // a time counts for the leaderboard only with a mouse path behind it and a human click rate
    const ranked = won && game.path.length >= 3 && game.actions.length / Math.max(1, game.ms / 1000) <= 20 && bbbv / (game.ms / 1000) <= 15;
    const run = { id, uid: u.id, name: u.name, level: game.level, mode: game.mode, won, ranked, ms: game.ms, bbbv, at: clock(), ...(game.level === "custom" && { w: game.w, h: game.h, m: game.m }) };
    await store.put("bv5:replays", id, { ...summary(run), w: game.w, h: game.h, themes: game.themes, mines: game.mines(), actions: game.actions, path: pack(game.path) });
    await store.put("bv5:runs", id, run);
    runs[id] = run;
    await trim(u.id);
    return { id, ranked };
  }
  // old replays make room; a player's best time on each board and hardest win are always kept
  async function trim(uid) {
    const mine = Object.values(runs).filter((r) => r.uid === uid).sort((a, b) => b.id - a.id);
    const best = new Map();
    for (const r of mine) if (r.ranked && r.level !== "custom" && (!best.has(r.level + r.mode) || r.ms < best.get(r.level + r.mode).ms)) best.set(r.level + r.mode, r);
    const top = hardest(mine);
    for (const r of mine.slice(KEEP)) {
      if (r === top || best.get(r.level + r.mode) === r) continue;
      delete runs[r.id];
      await store.remove("bv5:runs", r.id); await store.remove("bv5:replays", r.id);
    }
  }

  async function handle(conn, m) {
    const now = clock();
    switch (m.t) {
      case "register": case "login": {
        const name = String(m.name || "").trim(), pass = String(m.pass || "").slice(0, 100), lower = name.toLowerCase();
        const fails = (failures.get(conn.ip) || []).filter((t) => now - t < 600000);
        if (fails.length >= 10) return error("Too many tries. Wait a few minutes.");
        let u = users.get(lower);
        if (m.t === "register") {
          if (!NAME.test(name)) return error("Name: 3 to 16 letters, digits, spaces, _ or -.");
          if (pass.length < 6) return error("Password needs at least 6 characters.");
          if (u) return error("That name is taken.");
          if (!secret) return error("Sign up is unavailable right now.");
          const network = crypto.createHmac("sha256", secret).update(conn.ip).digest("hex");
          if ([...users.values()].filter((x) => x.ipFingerprint === network && x.created > now - REG_WINDOW).length >= MAX_PER_NETWORK) return error("Too many new accounts from this network. Try again later.");
          const salt = crypto.randomBytes(16).toString("hex");
          u = { id: crypto.randomBytes(8).toString("hex"), name, salt, hash: scrypt(pass, salt), ipFingerprint: network, created: now };
          users.set(lower, u); byId.set(u.id, u);
          await store.put("bv5:users", u.id, u);
        } else if (!(u ? same(u.hash, scrypt(pass, u.salt)) : (scrypt(pass, "none"), false))) {
          failures.set(conn.ip, [...fails, now]);
          return error("Wrong name or password.");
        }
        if (banned(u)) return error("This account is banned.");
        conn.user = u;
        return signIn(u);
      }
      case "resume": {
        const [id, key] = String(m.token || "").split("."), u = byId.get(id);
        if (!u || !key || banned(u) || !(sessions[id] || []).some((h) => same(h, sha(key)))) return { t: "signedout" };
        conn.user = u;
        return { t: "auth", name: u.name, token: m.token };
      }
      case "logout": {
        const [id, key] = String(m.token || "").split(".");
        if (conn.user?.id === id && key) { sessions[id] = (sessions[id] || []).filter((h) => h !== sha(key)); await store.put("bv5:sessions", id, sessions[id]); }
        conn.user = null;
        return { t: "signedout" };
      }
      case "new": {
        if (!(Object.hasOwn(LEVELS, m.level) || m.level === "custom") || !["ng", "g"].includes(m.mode)) return null;
        const own = m.level === "custom" ? Difficulty.fit(m.w, m.h, m.m) : LEVELS[m.level];
        const last = conn.game?.state === "playing" ? { n: conn.gameNo, mines: conn.game.mines() } : undefined;
        conn.game = new Game(m.level, m.mode, m.theme === "light" ? "light" : "dark", now, own);
        conn.gameNo = Number(m.n) || 0;
        const { w, h, m: mines } = own;
        return { t: "new", n: conn.gameNo, w, h, mines, last };
      }
      case "act": {
        if (!conn.game || m.n !== conn.gameNo) return null;
        const g = conn.game;
        g.move(m.path, now);
        // finding a board that needs no guess can take a moment, so it happens away from everyone else's games
        if (pool && !g.board && g.mode === "ng" && m.a === "o" && Number.isInteger(m.i) && m.i >= 0 && m.i < g.w * g.h)
          g.made = (g.level !== "custom" && pool.take(g.level, m.i)) || (await pool.make(g.w, g.h, g.m, m.i));
        const change = g.act(m.a, m.i, m.at, clock(), m.on);
        if (!change) return { t: "nothing", n: conn.gameNo, i: m.i };
        // the result goes out at once; saving follows, one game after another
        if (change.state !== "playing") {
          const game = conn.game, user = conn.user, n = conn.gameNo;
          conn.saving = Promise.resolve(conn.saving).catch(() => null).then(() => finish(game, user));
          conn.saving.then((saved) => saved && conn.push?.({ t: "saved", n, ...saved }), (e) => { console.error("saving failed:", e.message); conn.push?.({ t: "saved", n, failed: true }); });
        }
        return { ...change, t: "act", at: change.t, n: conn.gameNo };
      }
      case "path": if (conn.game && m.n === conn.gameNo && ["ready", "playing"].includes(conn.game.state)) conn.game.move(m.path, now); return null;
      case "theme": if (conn.game && m.n === conn.gameNo) conn.game.theme(m.theme === "light" ? "light" : "dark", m.at, now); return null;
      case "leaderboard": return Object.hasOwn(LEVELS, m.level) && ["ng", "g"].includes(m.mode) ? { t: "leaderboard", level: m.level, mode: m.mode, rows: board(m.level, m.mode) } : null;
      case "profile": { const u = users.get(String(m.name || "").toLowerCase()); return u && !banned(u) ? profile(u) : error("No player by that name."); }
      case "replay": {
        const id = Number(m.id), run = runs[id], replay = run && !banned(byId.get(run.uid) || {}) ? await store.get("bv5:replays", id) : null;
        return replay ? { t: "replay", replay: { ...replay, path: unpack(replay.path) } } : { ...error("That replay is gone."), replay: m.id };
      }
      default: return null;
    }
  }
  return { handle };
}
module.exports = { create };
