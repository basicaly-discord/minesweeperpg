"use strict";
// Accounts, games, leaderboard, profiles and replays. Each message gets one reply.
const crypto = require("crypto");
const { Game, LEVELS, MIN_3BV, pack, unpack } = require("./game");
const { clicking } = require("./watch");
const Elo = require("./elo");
const Flairs = require("../public/js/flairs");
const Difficulty = require("../public/js/difficulty");

const scrypt = (pass, salt) => crypto.scryptSync(pass, salt, 32).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const same = (a, b) => typeof a === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const NAME = /^[A-Za-z0-9_ -]{3,16}$/;
const KEEP = 30, MAX_REPORTS = 200;
// Admins, by name. These names cannot be registered, so only an account that already had one can be an admin.
const ADMINS = new Set(["x_x"]);
// one home usually has a whole IPv6 block, so those count as one network
const block = (ip) => { if (!ip.includes(":") || ip.includes(".")) return ip; const [a, b] = ip.split("::"), head = a.split(":"), tail = b ? b.split(":") : []; return [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail].slice(0, 4).map((x) => parseInt(x || "0", 16).toString(16)).join(":"); };

async function create(store, { secret = "", clock = Date.now, pool, check = async () => [], judge = async (round) => Elo.judge(round) } = {}) {
  const old = await store.all("ms:users");            // read only
  const fresh = await store.all("bv5:users");
  const sessions = await store.all("bv5:sessions");
  const runs = await store.all("bv5:runs");            // summaries; the replay itself is stored apart
  const users = new Map();                             // lower-case name -> account
  for (const u of [...Object.values(old), ...Object.values(fresh)]) if (u?.name && u.hash) users.set(u.name.toLowerCase(), u);
  const byId = new Map([...users.values()].map((u) => [u.id, u]));
  const failures = new Map();

  // bans made here are kept apart and win over whatever an earlier version stored
  const bans = await store.all("bv5:bans"), reports = await store.all("bv5:reports");
  const banned = (u) => (bans[u.id] ? bans[u.id].until : u.bannedUntil || 0) > clock();
  const isAdmin = (u) => Boolean(u) && ADMINS.has(u.name.toLowerCase());
  for (const n of ADMINS) { const u = users.get(n); console.log(`[admin] ${n}: ${u ? `account found, ${old[u.id] ? "from the earlier version" : "made in this version"}, admin before: ${Boolean(u.isAdmin)}` : "no such account, name reserved"}`); }
  const ratings = await store.all("bv5:elo"), rating = (u) => ratings[u.id]?.elo ?? Elo.START;
  async function rate(u, change) {
    const r = (ratings[u.id] ||= { elo: Elo.START, peak: Elo.START });
    r.elo = Math.max(Elo.START, r.elo + change); r.peak = Math.max(r.peak, r.elo);
    await store.put("bv5:elo", u.id, r);
  }
  // flairs: which ones a player has, and the one they chose to wear (null: the rarest is shown)
  const flairs = await store.all("bv5:flairs"), worn = (uid) => { const f = flairs[uid]; return f ? (f.worn ?? Flairs.best(Object.keys(f.got))).slice(0, Flairs.MAX) : []; };
  const badges = (uid) => [...(old[uid] ? ["legacy"] : []), ...worn(uid)];
  async function honour(u, games) {
    const f = (flairs[u.id] ||= { got: {}, worn: null }), wins = Object.values(u.counts || {}).reduce((n, c) => n + c.won, 0), fresh = [];
    for (const { run, round, judged } of games) {
      if (reports[run.id] || banned(u)) continue;
      const ids = Flairs.earned({ run: { ...run, ranked: counts3bv(run) }, numbers: new Set(round.actions.flatMap((x) => (x.c || []).map(([, n]) => n)).filter((n) => n > 0)), wins, peak: ratings[u.id]?.peak ?? Elo.START,
        efficiency: run.bbbv / Elo.clicks(round), flip: Boolean(judged?.guesses.some((g) => g.kind === "forced" && !g.lost && g.risk > 0.499)), worth: worth(run) });
      for (const id of ids) if (!f.got[id]) { f.got[id] = clock(); fresh.push(id); }
    }
    await store.put("bv5:flairs", u.id, f);
    if (fresh.length) live.forEach((c) => c.user === u && c.push?.({ t: "flair", ids: fresh }));
  }
  const saved = async (run) => { const replay = await store.get("bv5:replays", run.id); return replay && { run, round: { ...replay, path: unpack(replay.path) } }; };
  // players who were here before there were flairs get theirs from the games that are still saved
  function lookBack(u) {
    if (flairs[u.id]) return;
    flairs[u.id] = { got: {}, worn: null };
    later(async () => { const games = []; for (const run of Object.values(runs).filter((r) => r.uid === u.id)) { const g = await saved(run); if (g) games.push(g); } if (games.length) await honour(u, games); });
  }
  // after the cheat check, so a reported game holds its points back until an admin has looked
  async function grade(round, run, push, seen) {
    const u = byId.get(run.uid), judged = (seen.judged = await judge(round)); if (!runs[run.id] || banned(u)) return;
    const before = rating(u), { change, lines } = judged ? Elo.score({ ...round, level: run.level, ranked: counts3bv(run) }, before, judged) : { change: 0, lines: [[0, "Server busy, game not rated."]] };
    const held = Boolean(reports[run.id]) && change > 0;
    if (held) { reports[run.id].held = change; await store.put("bv5:reports", run.id, reports[run.id]); } else if (change) await rate(u, change);
    run.elo = { before, after: held ? before : rating(u), change, lines, held };
    await store.put("bv5:runs", run.id, run);
    push({ ...run.elo, title: Elo.title(run.elo.after) });
  }
  const live = new Set(); // connections of signed-in players
  const admins = (m) => live.forEach((c) => isAdmin(c.user) && c.push?.(m));
  const welcome = (conn, u, reply) => { conn.user = u; live.add(conn); lookBack(u); reply = { ...reply, elo: rating(u) }; return isAdmin(u) ? { ...reply, admin: true, reports: Object.keys(reports).length } : reply; };
  let checking = Promise.resolve();
  // id: the game it is about; without one, such as a game that was left, the report stands alone
  async function report(u, id, reasons, touch) {
    if (!reasons.length || banned(u)) return;
    const recent = id ? null : Object.values(reports).filter((x) => x.uid === u.id && x.alone && clock() - x.at < 600000).at(-1);
    const r = reports[id || recent?.id] || { id: id || (await store.next("bv5:seq")), uid: u.id, name: u.name, reasons: [], at: clock(), alone: !id };
    for (const x of reasons) { const same = r.reasons.findIndex((y) => y.kind === x.kind); same < 0 ? r.reasons.push(x) : (r.reasons[same] = x); }
    r.touch = Boolean(touch); reports[r.id] = r;
    // points already given for this game go back until the report is dismissed
    const given = id && !r.held && runs[id]?.elo; if (given && !given.held && given.change > 0) { await rate(u, -given.change); r.held = given.change; given.held = true; await store.put("bv5:runs", id, runs[id]); }
    await store.put("bv5:reports", r.id, r);
    // the oldest make room, first those of a player who already has many; their times stay off the leaderboard
    const mine = Object.values(reports).filter((x) => x.uid === u.id).sort((p, q) => p.id - q.id), all = Object.values(reports).sort((p, q) => p.id - q.id);
    for (const x of mine.length > 10 ? mine.slice(0, 1) : all.length > MAX_REPORTS ? all.slice(0, 1) : []) { const run = runs[x.id]; if (run) { run.ranked = false; await store.put("bv5:runs", run.id, run); } await dismiss(x.id); }
    admins({ t: "alert", reports: Object.keys(reports).length, text: `${u.name}: ${reasons[0].text}` });
  }
  const later = (work) => { checking = checking.catch(() => {}).then(work).catch((e) => console.error("report failed:", e.message)); };
  // what the live click check found goes with the game it happened in, or stands alone when that was not saved
  function hand(conn, u = conn.user, id = null) { const found = conn.flag; conn.flag = null; if (found && u) later(() => report(u, id, found)); }
  function inspect(game, run, push) {
    const round = { w: game.w, h: game.h, mines: game.mines(), actions: game.actions, path: game.path, ms: game.ms, won: run.won, bbbv: run.bbbv, touch: game.touch };
    later(async () => { const reasons = await check(round); if (runs[run.id]) await report(byId.get(run.uid), run.id, reasons, game.touch); });
    const seen = {};
    if (!run.casual) later(() => grade(round, run, push, seen));
    later(() => (runs[run.id] ? honour(byId.get(run.uid), [{ run, round, judged: seen.judged }]) : null));
  }
  const dismiss = async (id) => { delete reports[id]; await store.remove("bv5:reports", id); };
  function office() {
    const list = Object.values(reports).sort((p, q) => q.id - p.id).map((r) => ({ ...r, run: runs[r.id] ? summary(runs[r.id]) : null, banned: byId.has(r.uid) && banned(byId.get(r.uid)) }));
    const out = [...byId.values()].filter(banned).map((u) => ({ name: u.name, until: (bans[u.id] || { until: u.bannedUntil }).until, reason: bans[u.id]?.reason || u.banReason || "", by: bans[u.id]?.by || "", at: bans[u.id]?.at || null }));
    return { t: "admin", reports: list, banned: out.sort((p, q) => (q.at || 0) - (p.at || 0)) };
  }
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
  const counts3bv = (r) => r.won && r.ranked && r.bbbv >= (MIN_3BV[r.level] || 0);
  const summary = (r) => ({ id: r.id, name: r.name, level: r.level, mode: r.mode, won: r.won, ms: r.ms, bbbv: r.bbbv, at: r.at, ...size(r), worth: worth(r), casual: Boolean(r.casual), flair: badges(r.uid), elo: r.elo && !r.elo.held ? r.elo.change : null });
  // the win with the highest difficulty; the faster one when two are equal
  const hardest = (list) => list.filter((r) => r.won && r.ranked).reduce((a, r) => (!a || worth(r) > worth(a) || (worth(r) === worth(a) && r.ms < a.ms) ? r : a), null);
  function board(level, mode) {
    const best = new Map();
    for (const r of Object.values(runs)) {
      if (!counts3bv(r) || reports[r.id] || r.level !== level || r.mode !== mode || !byId.has(r.uid) || banned(byId.get(r.uid))) continue;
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
      const best = level === "custom" ? null : mine.filter((r) => counts3bv(r) && r.level === level && r.mode === mode).reduce((a, r) => (!a || r.ms < a.ms ? r : a), null);
      if (c.played) stats.push({ level, mode, played: c.played, won: c.won, best: best && best.ms, run: best && best.id });
    }
    const top = hardest(mine);
    return { t: "profile", name: u.name, joined: u.created || null, elo: rating(u), peak: ratings[u.id]?.peak ?? Elo.START, title: Elo.title(rating(u)), flairs: { got: flairs[u.id]?.got || {}, worn: badges(u.id) }, stats, hardest: top && summary(top), runs: mine.slice(0, KEEP).map(summary) };
  }
  // win counts for this version are kept apart, so records from earlier versions stay as they were
  const counts = await store.all("bv5:counts");
  for (const [id, c] of Object.entries(counts)) if (byId.has(id)) byId.get(id).counts = c;

  async function finish(game, u, push = () => {}) {
    if (!u || !game.board || banned(u)) return null;
    const won = game.state === "won", key = `${game.level}.${game.mode}`;
    u.counts ||= {}; const c = (u.counts[key] ||= { played: 0, won: 0 });
    c.played++; if (won) c.won++;
    await store.put("bv5:counts", u.id, u.counts);
    const id = await store.next("bv5:seq"), bbbv = game.bbbv();
    // a time counts for the leaderboard only with a mouse path behind it and a human click rate
    const ranked = won && !game.casual && game.path.length >= 3 && game.actions.length / Math.max(1, game.ms / 1000) <= 20 && bbbv / (game.ms / 1000) <= 15;
    const run = { id, uid: u.id, name: u.name, level: game.level, mode: game.mode, won, ranked, ms: game.ms, bbbv, at: clock(), ...(game.casual && { casual: true }), ...(game.level === "custom" && { w: game.w, h: game.h, m: game.m }) };
    await store.put("bv5:replays", id, { ...summary(run), w: game.w, h: game.h, themes: game.themes, mines: game.mines(), actions: game.actions, path: pack(game.path) });
    await store.put("bv5:runs", id, run);
    runs[id] = run;
    await trim(u.id);
    inspect(game, run, push);
    return { id, casual: Boolean(run.casual), ranked: counts3bv(run), ...(ranked && !counts3bv(run) && { low: bbbv, min: MIN_3BV[game.level] }) };
  }
  // old replays make room; a player's best time on each board and hardest win are always kept
  async function trim(uid) {
    const mine = Object.values(runs).filter((r) => r.uid === uid).sort((a, b) => b.id - a.id);
    const best = new Map();
    for (const r of mine) if (counts3bv(r) && r.level !== "custom" && (!best.has(r.level + r.mode) || r.ms < best.get(r.level + r.mode).ms)) best.set(r.level + r.mode, r);
    const top = hardest(mine);
    for (const r of mine.slice(KEEP)) {
      if (r === top || reports[r.id] || best.get(r.level + r.mode) === r) continue;
      delete runs[r.id];
      await store.remove("bv5:runs", r.id); await store.remove("bv5:replays", r.id);
    }
  }

  async function handle(conn, m) {
    const now = clock();
    switch (m.t) {
      case "register": case "login": {
        if (conn.user) return error("You are already signed in.");
        const name = String(m.name || "").trim(), pass = String(m.pass || "").slice(0, 100), lower = name.toLowerCase();
        const fails = (failures.get(conn.ip) || []).filter((t) => now - t < 600000);
        if (fails.length >= 10) return error("Too many tries. Wait a few minutes.");
        let u = users.get(lower);
        if (m.t === "register") {
          if (!NAME.test(name)) return error("Name: 3 to 16 letters, digits, spaces, _ or -.");
          if (pass.length < 6) return error("Password needs at least 6 characters.");
          if (u) return error("That name is taken.");
          if (!secret) return error("Sign up is unavailable right now.");
          if (ADMINS.has(lower)) return error("That name is reserved.");
          // one account for each network; earlier versions marked the full address, this one marks the block
          const mark = (x) => crypto.createHmac("sha256", secret).update(x).digest("hex"), network = mark(block(conn.ip)), marks = [network, mark(conn.ip)];
          if ([...byId.values()].some((x) => marks.includes(x.ipFingerprint))) return error("There is already an account from this network, and each one gets one account. Sign in to it instead.");
          const salt = crypto.randomBytes(16).toString("hex");
          u = { id: crypto.randomBytes(8).toString("hex"), name, salt, hash: scrypt(pass, salt), ipFingerprint: network, created: now };
          users.set(lower, u); byId.set(u.id, u);
          await store.put("bv5:users", u.id, u);
        } else if (!(u ? same(u.hash, scrypt(pass, u.salt)) : (scrypt(pass, "none"), false))) {
          failures.set(conn.ip, [...fails, now]);
          return error("Wrong name or password.");
        }
        if (banned(u)) { const b = bans[u.id], forever = b && b.until > now + 50 * 365 * 86400000; return error(`This account is banned${b && !forever ? ` until ${new Date(b.until).toISOString().slice(0, 10)}` : ""}.${b?.reason ? ` Reason: ${b.reason}` : ""}`); }
        return welcome(conn, u, await signIn(u));
      }
      case "resume": {
        const [id, key] = String(m.token || "").split("."), u = byId.get(id);
        if (!u || !key || banned(u) || !(sessions[id] || []).some((h) => same(h, sha(key)))) return { t: "signedout" };
        return welcome(conn, u, { t: "auth", name: u.name, token: m.token });
      }
      case "logout": {
        const [id, key] = String(m.token || "").split(".");
        if (conn.user?.id === id && key) { sessions[id] = (sessions[id] || []).filter((h) => h !== sha(key)); await store.put("bv5:sessions", id, sessions[id]); }
        conn.user = null; live.delete(conn);
        return { t: "signedout" };
      }
      case "new": {
        if (!(Object.hasOwn(LEVELS, m.level) || m.level === "custom") || !["ng", "g"].includes(m.mode)) return null;
        const own = m.level === "custom" ? Difficulty.fit(m.w, m.h, m.m) : LEVELS[m.level];
        if (conn.game?.state === "playing") hand(conn); // the game is being left
        conn.game = new Game(m.level, m.mode, m.theme === "light" ? "light" : "dark", now, own);
        conn.game.casual = m.ranked === false; // fixed for the whole game
        conn.gameNo = Number(m.n) || 0;
        const { w, h, m: mines } = own;
        return { t: "new", n: conn.gameNo, w, h, mines };
      }
      case "act": {
        if (!conn.game || m.n !== conn.gameNo) return null;
        const g = conn.game;
        if (m.touch) g.touch = true;
        g.move(m.path, now);
        // finding a board that needs no guess can take a moment, so it happens away from everyone else's games
        if (pool && !g.board && g.mode === "ng" && m.a === "o" && Number.isInteger(m.i) && m.i >= 0 && m.i < g.w * g.h)
          g.made = (g.level !== "custom" && pool.take(g.level, m.i)) || (await pool.make(g.w, g.h, g.m, m.i));
        const change = g.act(m.a, m.i, m.at, clock(), m.on);
        if (!change) return { t: "nothing", n: conn.gameNo, i: m.i };
        // the result goes out at once; saving follows, one game after another
        if (change.state !== "playing") {
          const game = conn.game, user = conn.user, n = conn.gameNo;
          conn.saving = Promise.resolve(conn.saving).catch(() => null).then(() => finish(game, user, (elo) => conn.push?.({ t: "elo", n, ...elo })));
          conn.saving.then((saved) => { conn.last = saved?.id || null; hand(conn, user, conn.last); }, () => {});
          conn.saving.then((saved) => saved && conn.push?.({ t: "saved", n, ...saved }), (e) => { console.error("saving failed:", e.message); conn.push?.({ t: "saved", n, failed: true }); });
        }
        return { ...change, t: "act", at: change.t, n: conn.gameNo };
      }
      case "taps": {
        // times are the player's own clock; only the gaps between them matter
        if (!conn.user || !Array.isArray(m.taps)) return null;
        for (const t of m.taps.slice(0, 300)) if (Array.isArray(t) && t.every(Number.isFinite)) (conn.taps ||= []).push([t[0], t[1], t[2] ? 1 : 0]);
        conn.taps = (conn.taps || []).slice(-300);
        const found = clicking(conn.taps); if (!found.length) return null;
        conn.taps = []; conn.flag = [...(conn.flag || []).filter((x) => !found.some((y) => y.kind === x.kind)), ...found];
        // during a game it waits for the end, so the report comes with the replay
        if (conn.game?.state !== "playing") { const u = conn.user; Promise.resolve(conn.saving).catch(() => null).then(() => hand(conn, u, conn.last && runs[conn.last] ? conn.last : null)); }
        return null;
      }
      case "path": if (conn.game && m.n === conn.gameNo && ["ready", "playing"].includes(conn.game.state)) conn.game.move(m.path, now); return null;
      case "theme": if (conn.game && m.n === conn.gameNo) conn.game.theme(m.theme === "light" ? "light" : "dark", m.at, now); return null;
      case "leaderboard": return Object.hasOwn(LEVELS, m.level) && ["ng", "g"].includes(m.mode) ? { t: "leaderboard", level: m.level, mode: m.mode, min: MIN_3BV[m.level], rows: board(m.level, m.mode) } : null;
      case "wear": {
        const f = conn.user && flairs[conn.user.id]; if (!f || !Array.isArray(m.ids)) return null;
        f.worn = [...new Set(m.ids.filter((id) => typeof id === "string" && Object.hasOwn(f.got, id)))].slice(0, Flairs.MAX);
        await store.put("bv5:flairs", conn.user.id, f);
        return { t: "worn", ids: badges(conn.user.id) };
      }
      case "ratings": return { t: "ratings", titles: Elo.TITLES, rows: [...byId.values()].filter((u) => ratings[u.id] && !banned(u)).map((u) => ({ name: u.name, flair: badges(u.id), elo: rating(u), peak: ratings[u.id].peak, title: Elo.title(rating(u)) })).sort((p, q) => q.elo - p.elo || q.peak - p.peak).slice(0, 100) };
      case "profile": { const u = users.get(String(m.name || "").toLowerCase()); return u && (!banned(u) || isAdmin(conn.user)) ? { ...profile(u), banned: banned(u) } : error("No player by that name."); }
      case "replay": {
        const id = Number(m.id), run = runs[id], replay = run && (isAdmin(conn.user) || !banned(byId.get(run.uid) || {})) ? await store.get("bv5:replays", id) : null;
        return replay ? { t: "replay", replay: { ...replay, path: unpack(replay.path), flair: badges(run.uid), elo: run.elo ? { ...run.elo, title: Elo.title(run.elo.after) } : null } } : { ...error("That replay is gone."), replay: m.id };
      }
      /* admins only; everyone else gets no answer */
      case "admin": return isAdmin(conn.user) ? office() : null;
      case "admin_dismiss": if (!isAdmin(conn.user)) return null; {
        const r = reports[m.id]; if (!r) return office();
        await dismiss(r.id);
        // cleared: the points that were held back are given after all
        if (r.held && byId.has(r.uid)) { await rate(byId.get(r.uid), r.held); const run = runs[r.id]; if (run?.elo) { run.elo.held = false; await store.put("bv5:runs", run.id, run); } }
        const u = byId.get(r.uid), run = runs[r.id]; if (u && run) later(async () => { const g = await saved(run); if (g) await honour(u, [g]); });
        return office();
      }
      case "admin_ban": case "admin_unban": {
        if (!isAdmin(conn.user)) return null;
        const u = users.get(String(m.name || "").trim().toLowerCase()), days = Number(m.days);
        if (!u) return error("No player by that name.");
        if (isAdmin(u)) return error("An admin cannot be banned.");
        const ban = m.t === "admin_ban", reason = String(m.reason || "").replace(/\s+/g, " ").trim().slice(0, 120);
        bans[u.id] = { until: ban ? now + (days > 0 && days <= 3650 ? days : 36500) * 86400000 : 0, reason: ban ? reason : "", by: conn.user.name, at: now };
        await store.put("bv5:bans", u.id, bans[u.id]);
        if (ban) {
          // signed out everywhere at once; the reports about them are settled
          sessions[u.id] = []; await store.put("bv5:sessions", u.id, []);
          for (const c of [...live]) if (c.user === u) { c.user = null; live.delete(c); c.push?.({ t: "signedout", text: "This account has been banned." }); }
          for (const r of Object.values(reports)) if (r.uid === u.id) await dismiss(r.id);
        }
        return office();
      }
      default: return null;
    }
  }
  return { handle, leave: (conn) => { hand(conn); live.delete(conn); }, checked: () => checking };
}
module.exports = { create };
