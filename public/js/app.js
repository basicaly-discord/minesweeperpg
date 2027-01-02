"use strict";
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LEVELS = { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert" }, MODES = { ng: "No guess", g: "Classic" };
const secs = (ms) => (ms / 1000).toFixed(2) + "s";
const day = (t) => (t ? new Date(t).toLocaleDateString() : "—");
const prefs = {
  level: "beginner", mode: "ng", theme: "dark", token: "",
  load() { try { Object.assign(this, JSON.parse(localStorage.getItem("bvforge") || "{}")); } catch {} },
  save() { try { localStorage.setItem("bvforge", JSON.stringify({ level: this.level, mode: this.mode, theme: this.theme, token: this.token })); } catch {} },
};
let name = "", socket, waiting = [], on = {};

/* ---------- the connection ---------- */
function send(m) { if (socket?.readyState === 1) socket.send(JSON.stringify(m)); else waiting.push(m); }
function connect() {
  socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`);
  socket.onopen = () => {
    if (prefs.token) socket.send(JSON.stringify({ t: "resume", token: prefs.token }));
    waiting.splice(0).forEach(send);
    on.connected?.();
  };
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === "auth") { name = m.name; prefs.token = m.token; prefs.save(); $("#me").textContent = name; if (location.hash === "#/profile") render(); on.auth?.(); }
    else if (m.t === "signedout") { name = ""; prefs.token = ""; prefs.save(); $("#me").textContent = "Sign in"; if (location.hash === "#/profile") render(); }
    else on[m.t]?.(m);
  };
  socket.onclose = () => { waiting = []; on.lost?.(); setTimeout(connect, 1500); };
}

const seg = (id, options, now) => `<span class="seg" id="${id}">${Object.entries(options).map(([v, label]) => `<button data-v="${v}" aria-pressed="${v === now}">${label}</button>`).join("")}</span>`;
const segClick = (el, choose) => (el.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; [...el.children].forEach((x) => x.setAttribute("aria-pressed", x === b)); choose(b.dataset.v); });
const frame = () => `<div class="frame"><div class="head"><span class="led mines" role="img"></span><button class="smiley" aria-label="New game" title="New game (F2)"></button><span class="led time" role="img"></span></div><div class="grid"></div></div>`;
let cleanup = [];
const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); cleanup.push(() => target.removeEventListener(type, fn, options)); };

/* ---------- playing ---------- */
function play(main) {
  main.innerHTML = `<div class="row">${seg("level", LEVELS, prefs.level)}${seg("mode", MODES, prefs.mode)}</div>
    <div class="scroll">${frame()}</div><p class="say" aria-live="polite"></p><section class="stats" hidden></section>`;
  const grid = $(".grid", main), face = $(".smiley", main), say = (text, bad) => { const s = $(".say", main); s.innerHTML = text; s.className = "say" + (bad ? " bad" : ""); };
  let view, n = 0, mineTotal = 0, started = 0, over = false, path = [], timer, pending = false, ready = false;
  const now = () => (started ? Math.round(performance.now() - started) : 0);
  const setFace = (f) => face.style.setProperty("--f", f);
  const counter = () => Led.set($(".mines", main), mineTotal - view.flags.size);
  const clock = (s) => Led.set($(".time", main), s);
  clock(0); Led.set($(".mines", main), 0);
  // what the stats need to know about the game being played
  let log = { path: [], actions: [] };
  const report = (mines, more) => Stats.show($(".stats", main), { w: view.w, h: view.h, mines, level: prefs.level, path: log.path, actions: log.actions, ...more });
  let left = null;
  const fresh = () => {
    left = started && !over ? { n, ms: now(), w: view.w, h: view.h, path: log.path, actions: log.actions } : null;
    log = { path: [], actions: [] };
    n++; over = false; started = 0; path = []; ready = false; pending = false; clearInterval(timer); setFace(0); say("");
    clock(0);
    send({ t: "new", n, level: prefs.level, mode: prefs.mode, theme: prefs.theme });
  };
  const flush = () => { if (path.length && ready && !over) send({ t: "path", n, path: path.splice(0, 300) }); };
  const act = (a, i) => {
    if (over || !ready || i === null || (pending && !started)) return;
    const cell = view.cells[i], flag = view.flags.has(i);
    if (a === "o" && cell !== null) a = "c";
    if ((a === "o" && flag) || (a === "f" && (cell !== null || !started)) || (a === "c" && !cell)) return;
    if (!started) pending = true;
    send({ t: "act", n, a, i, at: now(), path: path.splice(0, 400) });
  };

  /* the mouse, in squares from the board's top left corner, exactly as it moves */
  const where = (e) => { const r = grid.getBoundingClientRect(), edge = grid.clientLeft, size = (r.width - 2 * edge) / view.w; return [(e.clientX - r.left - edge) / size, (e.clientY - r.top - edge) / size]; };
  const sample = (e, held = e.buttons) => {
    if (!view || over) return;
    const [x, y] = where(e);
    // before the first click only the latest spot matters: it is where the replay's cursor starts
    if (!started) { path = []; log.path = []; }
    const t = now(), before = path.at(-1);
    if (started && before && t - before[0] < 8 && before[3] === (held ? 1 : 0)) return;
    path.push([t, Math.round(x * 100) / 100, Math.round(y * 100) / 100, held ? 1 : 0]);
    log.path.push(path.at(-1));
    if (path.length >= 300) flush();
  };
  listen(window, "pointermove", (e) => (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]).forEach((p) => sample(p, e.buttons)));
  const sink = (e, held) => view && Board.press(grid, held && !over ? index(e) : null);
  listen(window, "pointermove", (e) => sink(e, e.buttons & 1));
  const index = (e) => { const c = e.target.closest(".cell"); return c && grid.contains(c) ? [...grid.children].indexOf(c) : null; };
  let held = 0, hold = false;
  grid.oncontextmenu = (e) => e.preventDefault();
  grid.onpointerdown = (e) => {
    sample(e, 1);
    const i = index(e); hold = false;
    if (e.button === 2) return act("f", i);
    if (e.button === 1) { e.preventDefault(); return act("c", i); }
    if (!over) setFace(1);
    sink(e, 1);
    if (e.pointerType !== "mouse") held = setTimeout(() => { hold = true; navigator.vibrate?.(15); act("f", i); }, 320);
  };
  listen(window, "pointerup", (e) => {
    clearTimeout(held); sample(e, 0); sink(e, 0);
    if (!over) setFace(0);
    if (e.button === 0 && !hold && e.target.closest(".grid") === grid) act("o", index(e));
  });
  listen(window, "pointercancel", (e) => { clearTimeout(held); sink(e, 0); });
  listen(window, "keydown", (e) => { if (e.key === "F2") { e.preventDefault(); fresh(); } });

  face.onclick = fresh;
  segClick($("#level", main), (v) => { prefs.level = v; prefs.save(); fresh(); });
  segClick($("#mode", main), (v) => { prefs.mode = v; prefs.save(); fresh(); });

  on.new = (m) => {
    if (m.n !== n) return;
    if (left && m.last?.n === left.n) Stats.show($(".stats", main), { ...left, mines: m.last.mines, abandoned: true });
    left = null;
    view = Board.view(m.w, m.h); mineTotal = m.mines; ready = true;
    $(".frame", main).style.setProperty("--cell", Board.size(m.w, main.clientWidth) + "px");
    Board.build(grid, view); counter();
  };
  on.act = (m) => {
    if (m.n !== n) return;
    pending = false;
    if (!started) {
      // the clock starts at the first click; samples taken while waiting move onto it
      started = performance.now() - m.at; path = path.map((p) => [0, p[1], p[2], p[3]]);
      clearInterval(timer); timer = setInterval(() => clock(now() / 1000), 200);
      if (prefs.mode === "ng" && m.mode === "g") say("No board without a guess came up in time, so this one is a classic board.", true);
    }
    Board.apply(view, m); log.actions.push({ t: m.at, a: m.a, i: m.i, on: m.on, c: m.c, hit: m.hit });
    if (m.state !== "playing") {
      over = true; clearInterval(timer); view.mines = m.mines;
      if (m.state === "won") m.mines.forEach((i) => view.flags.add(i));
      setFace(m.state === "won" ? 3 : 2);
      clock(m.ms / 1000);
      const replay = m.saved ? ` <a href="#/replay/${m.saved.id}">Watch replay</a>` : name ? "" : ` <a href="#/profile">Sign in</a> to save times and replays.`;
      say(`${m.state === "won" ? `Cleared in ${secs(m.ms)}.` : "Boom."}${m.state === "won" && m.saved && !m.saved.ranked ? " Not counted for the leaderboard." : ""}${replay}`, m.state !== "won");
      report(m.mines, { won: m.state === "won", ms: m.ms });
    }
    Board.draw(grid, view); counter();
    Fx.play(grid, view, m, m.state);
    Sound.play(m, m.state);
  };
  on.connected = fresh;
  on.auth = () => { if (!started) fresh(); };
  on.lost = () => { ready = false; clearInterval(timer); say("Connection lost. Reconnecting…", true); };
  const ticker = setInterval(flush, 1000);
  cleanup.push(() => { clearInterval(timer); clearInterval(ticker); });
  play.theme = () => { if (started && !over) send({ t: "theme", n, theme: prefs.theme, at: now() }); else if (ready && !started) fresh(); };
  if (socket?.readyState === 1) fresh();
}

/* ---------- leaderboard and profiles ---------- */
const playerLink = (n) => `<a href="#/profile/${encodeURIComponent(n)}">${esc(n)}</a>`;
function leaderboard(main) {
  main.innerHTML = `<h1>Leaderboard</h1><div class="row">${seg("level", LEVELS, prefs.level)}${seg("mode", MODES, prefs.mode)}</div><div id="rows"></div>`;
  const ask = () => send({ t: "leaderboard", level: prefs.level, mode: prefs.mode });
  segClick($("#level", main), (v) => { prefs.level = v; prefs.save(); ask(); });
  segClick($("#mode", main), (v) => { prefs.mode = v; prefs.save(); ask(); });
  on.leaderboard = (m) => {
    if (m.level !== prefs.level || m.mode !== prefs.mode) return;
    $("#rows", main).innerHTML = m.rows.length ? `<table><tr><th>#</th><th>Player</th><th>Time</th><th>3BV/s</th><th>Date</th><th></th></tr>${m.rows.map((r, k) => `<tr><td>${k + 1}</td><td>${playerLink(r.name)}</td><td>${secs(r.ms)}</td><td>${(r.bbbv / (r.ms / 1000)).toFixed(2)}</td><td>${day(r.at)}</td><td><a href="#/replay/${r.id}">Replay</a></td></tr>`).join("")}</table>` : "<p>No times yet. The first one is yours to take.</p>";
  };
  on.connected = ask;
  ask();
}
function profile(main, who) {
  const target = who ? decodeURIComponent(who) : name;
  if (!target) {
    main.innerHTML = `<h1>Sign in</h1><form><input name="name" placeholder="Name" aria-label="Name" autocomplete="username" maxlength="16" required><input name="pass" type="password" placeholder="Password" aria-label="Password" autocomplete="current-password" required><button class="go" value="login">Sign in</button><button value="register">Create account</button></form><p class="say bad" aria-live="polite"></p><p class="say">Accounts from the old BVForge work here.</p>`;
    $("form", main).onsubmit = (e) => { e.preventDefault(); const f = e.target; send({ t: e.submitter?.value || "login", name: f.elements.name.value, pass: f.elements.pass.value }); };
    on.error = (m) => ($(".say", main).textContent = m.text);
    return;
  }
  main.innerHTML = "<p>Loading…</p>";
  on.error = (m) => (main.innerHTML = `<p>${esc(m.text)}</p>`);
  on.profile = (p) => {
    main.innerHTML = `<h1>${esc(p.name)}</h1><p class="say">Joined ${day(p.joined)}</p>
      ${p.stats.length ? `<table><tr><th>Board</th><th>Played</th><th>Won</th><th>Best</th></tr>${p.stats.map((s) => `<tr><td>${LEVELS[s.level]} · ${MODES[s.mode]}</td><td>${s.played}</td><td>${s.won}</td><td>${s.best ? secs(s.best) : "—"}</td></tr>`).join("")}</table>` : "<p>No games yet.</p>"}
      ${p.runs.length ? `<h2>Recent games</h2><table><tr><th>Board</th><th>Result</th><th>Date</th><th></th></tr>${p.runs.map((r) => `<tr><td>${LEVELS[r.level]} · ${MODES[r.mode]}</td><td>${r.won ? secs(r.ms) : "Lost"}</td><td>${day(r.at)}</td><td><a href="#/replay/${r.id}">Replay</a></td></tr>`).join("")}</table>` : ""}
      ${p.name === name ? '<button id="out">Sign out</button>' : ""}`;
    const out = $("#out", main); if (out) out.onclick = () => send({ t: "logout", token: prefs.token });
  };
  on.connected = () => send({ t: "profile", name: target });
  send({ t: "profile", name: target });
}

/* ---------- replays ---------- */
const CURSOR = '<svg class="cursor" viewBox="0 0 12 18"><path d="M0 0v14l3.500-3 2.500 6 3-1.300-2.500-5.700H11z" fill="#fff" stroke="#000"/></svg>';
function replay(main, id) {
  main.innerHTML = "<p>Loading…</p>";
  on.error = (m) => (main.innerHTML = `<p>${esc(m.text)}</p>`);
  on.replay = ({ replay: r }) => {
    main.innerHTML = `<p>${playerLink(r.name)} · ${LEVELS[r.level]} · ${MODES[r.mode]} · ${r.won ? secs(r.ms) : "Lost"} · ${day(r.at)}</p>
      <div class="scroll"><div class="theatre"><div class="stagebox">${frame()}${CURSOR}</div></div></div>
      <div class="row"><button id="pp">Pause</button><input id="seek" type="range" min="0" aria-label="Position"><select id="speed" aria-label="Speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></div><section class="stats" hidden></section>`;
    const theatre = $(".theatre", main), grid = $(".grid", main), cursor = $(".cursor", main), face = $(".smiley", main), seek = $("#seek", main);
    const end = Math.max(r.ms, r.actions.at(-1)?.t || 0, r.path.at(-1)?.[0] || 0);
    seek.max = end;
    const size = Board.size(r.w, main.clientWidth - 40);
    $(".frame", main).style.setProperty("--cell", size + "px");
    let view, next, at = 0, running = true, last = null, frameId;
    const reset = () => { view = Board.view(r.w, r.h); next = 0; Board.build(grid, view); };
    const show = (animate) => {
      // the board as it was, in the theme the player had on at that moment
      theatre.dataset.theme = r.themes.filter(([t]) => t <= at).at(-1)?.[1] || r.themes[0][1];
      let changed = false;
      const fresh = [];
      while (next < r.actions.length && r.actions[next].t <= at) { fresh.push(r.actions[next]); Board.apply(view, r.actions[next++]); changed = true; }
      const done = next === r.actions.length && at >= r.ms;
      if (done) { view.mines = r.mines; if (r.won) r.mines.forEach((i) => view.flags.add(i)); changed = true; }
      if (changed) Board.draw(grid, view);
      if (animate) fresh.forEach((a) => {
        const state = a === r.actions.at(-1) ? (r.won ? "won" : "lost") : "playing";
        Fx.play(grid, view, a, state); Sound.play(a, state);
      });
      face.style.setProperty("--f", done ? (r.won ? 3 : 2) : 0);
      Led.set($(".mines", main), r.mines.length - view.flags.size);
      Led.set($(".time", main), Math.min(at, r.ms) / 1000);
      // the cursor, between the two samples around this moment
      let lo = 0, hi = r.path.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (r.path[mid][0] <= at) lo = mid; else hi = mid - 1; }
      const a = r.path[lo], b = r.path[lo + 1] || a;
      cursor.hidden = !a;
      if (a) {
        const k = b[0] > a[0] ? Math.max(0, Math.min(1, (at - a[0]) / (b[0] - a[0]))) : 0, x = a[1] + (b[1] - a[1]) * k, y = a[2] + (b[2] - a[2]) * k;
        const box = $(".stagebox", main).getBoundingClientRect(), g = grid.getBoundingClientRect();
        cursor.style.transform = `translate(${g.left - box.left + grid.clientLeft + x * size}px,${g.top - box.top + grid.clientTop + y * size}px)`;
        cursor.classList.toggle("down", Boolean(a[3]));
        const inside = x >= 0 && y >= 0 && x < r.w && y < r.h;
        Board.press(grid, a[3] && inside && at < r.ms ? Math.floor(y) * r.w + Math.floor(x) : null);
      }
      seek.value = at;
    };
    const tick = (time) => {
      if (running && last !== null) at = Math.min(end, at + (time - last) * Number($("#speed", main).value));
      last = time;
      show(running);
      if (at >= end && running) { running = false; $("#pp", main).textContent = "Replay"; }
      frameId = requestAnimationFrame(tick);
    };
    const jump = (t) => { at = t; reset(); show(); };
    $("#pp", main).onclick = (e) => { if (at >= end) jump(0); running = !running; e.currentTarget.textContent = running ? "Pause" : "Play"; };
    seek.oninput = () => jump(Number(seek.value));
    Stats.show($(".stats", main), r, (t) => { running = false; $("#pp", main).textContent = "Play"; jump(t); $(".theatre", main).scrollIntoView({ block: "nearest" }); });
    reset(); frameId = requestAnimationFrame(tick);
    cleanup.push(() => cancelAnimationFrame(frameId));
  };
  on.connected = () => send({ t: "replay", id });
  send({ t: "replay", id });
}

function credits(main) {
  main.innerHTML = `<h1>Credits</h1><p>Numbers from Minesweeper graphics by <a href="https://commons.wikimedia.org/wiki/File:Minesweeper_1.svg">Kazukiokumura</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, recoloured for the dark theme and shared under the same licence.</p><p>Font: Tektur, <a href="https://openfontlicense.org">SIL Open Font License</a>.</p>`;
}

function render() {
  cleanup.splice(0).forEach((f) => f()); on = {}; play.theme = null;
  const [page, arg] = location.hash.replace(/^#\/?/, "").split("/");
  const view = document.createElement("div");
  $("main").replaceChildren(view);
  ({ leaderboard, profile, replay, credits }[page] || play)(view, arg);
  document.querySelectorAll("nav a").forEach((a) => a.setAttribute("aria-current", (a.hash.split("/")[1] || "") === (page || "") ? "page" : "false"));
}
function theme() {
  document.documentElement.dataset.theme = prefs.theme;
  $("#theme").textContent = prefs.theme === "dark" ? "Light" : "Dark";
}
prefs.load(); theme();
const soundLabel = () => ($("#sound").textContent = Sound.on ? "Sound on" : "Sound off");
$("#sound").onclick = () => { Sound.toggle(); soundLabel(); };
soundLabel();
$("#theme").onclick = () => { prefs.theme = prefs.theme === "dark" ? "light" : "dark"; prefs.save(); theme(); play.theme?.(); };
addEventListener("hashchange", render);
connect(); render();
