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
  const grid = $(".grid", main), box = $(".frame", main), face = $(".smiley", main), panel = $(".stats", main);
  const say = (text, bad) => { const s = $(".say", main); s.innerHTML = text; s.className = "say" + (bad ? " bad" : ""); };
  let view, n = 0, mineTotal = 0, started = 0, over = false, ready = false, timer, left = null;
  let path = [], log = { path: [], actions: [] }; // path: still to send; log: the whole game, for the stats
  const now = () => (started ? Math.round(performance.now() - started) : 0);
  const setFace = (f) => face.style.setProperty("--f", f);
  const counter = () => Led.set($(".mines", main), mineTotal - view.flags.size);
  const clock = (s) => Led.set($(".time", main), s);
  const live = () => view && ready && !over;
  clock(0); Led.set($(".mines", main), 0);

  const fresh = () => {
    left = started && !over ? { n, ms: now(), w: view.w, h: view.h, ...log } : null;
    n++; over = false; started = 0; path = []; log = { path: [], actions: [] }; ready = false; clearInterval(timer); setFace(0); say(""); clock(0);
    send({ t: "new", n, level: prefs.level, mode: prefs.mode, theme: prefs.theme });
  };
  const flush = () => { if (path.length && live()) send({ t: "path", n, path: path.splice(0, 300) }); };
  const post = (a, i, more) => send({ t: "act", n, a, i, at: now(), path: path.splice(0, 400), ...more });

  // what a click does shows at once; the server then says what was under the square
  const open = (i) => {
    if (!live() || i === null || view.flags.has(i) || view.cells[i] === 0) return;
    if (view.cells[i]) { if (Board.around(view.w, view.h, i).some((j) => view.cells[j] === null && !view.flags.has(j))) { Sound.tap(); post("c", i); } return; }
    if (!started) { started = performance.now(); timer = setInterval(() => clock(now() / 1000), 100); }
    view.wait.add(i); Board.draw(grid, view); Sound.tap(); post("o", i);
  };
  const flag = (i) => {
    if (!live() || !started || i === null || view.cells[i] !== null || view.wait.has(i)) return;
    const on = view.flags.has(i) ? 0 : 1, a = { a: "f", i, on };
    Board.apply(view, a); Board.draw(grid, view); counter();
    Fx.play(grid, view, a, "playing"); Sound.play(a, "playing"); post("f", i, { on });
  };

  /* the mouse, in squares from the board's top left corner, exactly as it moves */
  const measure = () => { const r = grid.getBoundingClientRect(), edge = grid.clientLeft; return { x: r.left + edge, y: r.top + edge, size: (r.width - 2 * edge) / view.w }; };
  const sample = (e, held, m) => {
    if (!live()) return;
    const x = Math.round(((e.clientX - m.x) / m.size) * 100) / 100, y = Math.round(((e.clientY - m.y) / m.size) * 100) / 100;
    // before the first click only the latest spot matters: it is where the replay's cursor starts
    if (!started) { path = []; log.path = []; }
    const t = now(), before = path.at(-1);
    if (started && before && t - before[0] < 8 && before[3] === (held ? 1 : 0)) return;
    path.push([t, x, y, held ? 1 : 0]); log.path.push(path.at(-1));
    if (path.length >= 300) flush();
  };
  // the square under the pointer; a hair outside the edge still counts
  const cellAt = (e, m = measure()) => {
    const x = (e.clientX - m.x) / m.size, y = (e.clientY - m.y) / m.size, near = 0.2;
    if (x < -near || y < -near || x >= view.w + near || y >= view.h + near) return null;
    return Math.max(0, Math.min(view.h - 1, Math.floor(y))) * view.w + Math.max(0, Math.min(view.w - 1, Math.floor(x)));
  };
  const sink = (i) => { if (view) Board.press(grid, view, over ? null : i); };

  let leftDown = null, both = false; // leftDown: the square where the left button went down
  listen(window, "pointermove", (e) => {
    if (!view || e.pointerType === "touch") return;
    const m = measure(), all = e.getCoalescedEvents?.() || [];
    (all.length ? all : [e]).forEach((p) => sample(p, e.buttons, m));
    sink(leftDown !== null || both ? cellAt(e, m) : null);
  });
  grid.oncontextmenu = (e) => e.preventDefault();
  // mouse events report every button on its own, even when one goes down before another is up
  listen(grid, "mousedown", (e) => {
    e.preventDefault(); if (!live()) return;
    const m = measure(), i = cellAt(e, m); sample(e, 1, m);
    if (e.button === 0) { leftDown = i; if (e.buttons & 2 && view.cells[i]) both = true; setFace(1); sink(i); Sound.press(); }
    else if (e.button === 1) { both = true; setFace(1); sink(i); Sound.press(); }
    else if (e.button === 2) {
      if (view.cells[i]) { if (leftDown !== null) both = true; return; }
      // a left click that was still being released when the flag came
      if (leftDown !== null && leftDown !== i) open(leftDown);
      leftDown = null; sink(null); setFace(0); flag(i);
    }
  });
  listen(window, "mouseup", (e) => {
    if (!view) return;
    const m = measure(); if (live()) sample(e, e.buttons, m);
    const i = cellAt(e, m), was = leftDown, chord = both;
    if (chord) { both = false; leftDown = null; } else if (e.button === 0) leftDown = null; else return;
    sink(null); if (!over) setFace(0);
    if (chord) { if (i !== null && view.cells[i]) open(i); } else if (was !== null) open(i);
  });
  listen(window, "blur", () => { leftDown = null; both = false; sink(null); });
  // touch: tap opens, hold flags
  let hold = 0, touch = null;
  listen(grid, "pointerdown", (e) => {
    if (e.pointerType === "mouse" || !live()) return;
    const m = measure(), i = cellAt(e, m); sample(e, 1, m); touch = i; sink(i); setFace(1);
    clearTimeout(hold); hold = setTimeout(() => { touch = null; sink(null); navigator.vibrate?.(15); view.cells[i] ? open(i) : flag(i); }, 260);
  });
  const lift = (e, tap) => { if (!view || e.pointerType === "mouse") return; clearTimeout(hold); if (live()) sample(e, 0, measure()); sink(null); if (!over) setFace(0); if (tap && touch !== null && cellAt(e) === touch) open(touch); touch = null; };
  listen(window, "pointerup", (e) => lift(e, true));
  listen(window, "pointercancel", (e) => lift(e, false));
  // a tap is also sent as mouse events; those must not count twice
  listen(grid, "touchend", (e) => e.cancelable && e.preventDefault(), { passive: false });
  listen(window, "keydown", (e) => { if (e.key === "F2") { e.preventDefault(); fresh(); } });

  face.onclick = fresh;
  segClick($("#level", main), (v) => { prefs.level = v; prefs.save(); fresh(); });
  segClick($("#mode", main), (v) => { prefs.mode = v; prefs.save(); fresh(); });

  on.new = (m) => {
    if (m.n !== n) return;
    if (left && m.last?.n === left.n) Stats.show(panel, { ...left, mines: m.last.mines, abandoned: true });
    left = null; view = Board.view(m.w, m.h); mineTotal = m.mines; ready = true;
    box.style.setProperty("--cell", Board.size(m.w, main.clientWidth) + "px");
    grid.classList.add("live"); Board.build(grid, view); counter();
  };
  on.nothing = (m) => { if (m.n === n && view) { view.wait.delete(m.i); Board.draw(grid, view); } };
  on.act = (m) => {
    if (m.n !== n) return;
    if (!log.actions.length && prefs.mode === "ng" && m.mode === "g") say("No board without a guess came up in time, so this one is a classic board.", true);
    log.actions.push({ t: m.at, a: m.a, i: m.i, on: m.on, c: m.c, hit: m.hit });
    view.wait.delete(m.i);
    if (m.a === "f") return; // already shown
    Board.apply(view, m);
    if (m.state !== "playing") {
      over = true; clearInterval(timer); view.mines = m.mines; view.wait.clear(); sink(null); grid.classList.remove("live");
      if (m.state === "won") m.mines.forEach((i) => view.flags.add(i));
      setFace(m.state === "won" ? 3 : 2); clock(m.ms / 1000);
      say(`${m.state === "won" ? `Cleared in ${secs(m.ms)}.` : "You hit a mine."}<span></span>${name ? "" : ' <a href="#/profile">Sign in</a> to save times and replays.'}`, m.state !== "won");
    }
    Board.draw(grid, view); counter();
    Fx.play(grid, view, m, m.state); Sound.play(m, m.state, true);
    // the stats wait until the ending has played
    if (over) { const round = { w: view.w, h: view.h, mines: m.mines, won: m.state === "won", ms: m.ms, ...log }, game = n; setTimeout(() => panel.isConnected && (n === game || panel.hidden) && Stats.show(panel, round), 350); }
  };
  on.saved = (m) => {
    const spot = m.n === n && over && $(".say span", main);
    if (spot) spot.innerHTML = m.failed ? " This game could not be saved." : `${view.hit < 0 && !m.ranked ? " Not counted for the leaderboard." : ""} <a href="#/replay/${m.id}">Watch replay</a>`;
  };
  on.connected = fresh;
  on.auth = () => { if (!started) fresh(); };
  on.lost = () => { ready = false; clearInterval(timer); say("Connection lost. Reconnecting…", true); };
  const ticker = setInterval(flush, 1000);
  cleanup.push(() => { clearInterval(timer); clearInterval(ticker); clearTimeout(hold); });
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
        Board.press(grid, view, a[3] && inside && at < r.ms ? Math.floor(y) * r.w + Math.floor(x) : null);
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
