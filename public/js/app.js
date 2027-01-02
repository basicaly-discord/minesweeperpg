"use strict";
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LEVELS = { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert" }, MODES = { ng: "No guess", g: "Classic" };
const levelName = (r) => LEVELS[r.level] || (r.w ? `Custom ${r.w}×${r.h}, ${r.m} mines` : "Custom");
const secs = (ms) => (ms / 1000).toFixed(2) + "s";
const day = (t) => (t ? new Date(t).toLocaleDateString() : "—");
const prefs = {
  level: "beginner", mode: "ng", theme: "dark", token: "", custom: { w: 20, h: 20, m: 70 }, stats: false, ranked: true,
  load() { try { Object.assign(this, JSON.parse(localStorage.getItem("bvforge") || "{}")); } catch {} },
  save() { try { localStorage.setItem("bvforge", JSON.stringify({ level: this.level, mode: this.mode, theme: this.theme, token: this.token, custom: this.custom, stats: this.stats, ranked: this.ranked })); } catch {} },
};
let name = "", socket, waiting = [], on = {};
const replays = new Map(), asked = new Map(); // number -> promise; number -> how to settle it
function getReplay(id) {
  id = Number(id);
  if (!replays.has(id)) {
    const wait = new Promise((resolve, reject) => asked.set(id, { resolve, reject }));
    wait.catch(() => replays.delete(id)); replays.set(id, wait); send({ t: "replay", id });
    if (replays.size > 20) replays.delete(replays.keys().next().value);
  }
  return replays.get(id);
}
function settle(id, how, value) { asked.get(id)?.[how](value); asked.delete(id); }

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
    if (m.t === "auth") { name = m.name; prefs.token = m.token; prefs.save(); rated(m.elo); office(m.admin, m.reports); if (location.hash === "#/profile") render(); on.auth?.(); }
    else if (m.t === "alert") { office(true, m.reports); notice(m.text); on.alert?.(); }
    else if (m.t === "signedout") { if (m.text) notice(m.text); office(false); name = ""; prefs.token = ""; prefs.save(); $("#me").textContent = "Sign in"; if (location.hash === "#/profile") render(); }
    else if (m.t === "flair") notice(`New flair${m.ids.length > 1 ? "s" : ""}:`, ` ${chips(m.ids)}`);
    else if (m.t === "elo" && !on.elo) { if (!m.held) rated(m.after); }
    else if (m.t === "replay") settle(m.replay.id, "resolve", m.replay);
    else if (m.t === "error" && m.replay !== undefined) settle(Number(m.replay), "reject", m.text);
    else on[m.t]?.(m);
  };
  socket.onclose = () => { waiting = []; [...asked.keys()].forEach((id) => settle(id, "reject", "Connection lost. Try again.")); on.lost?.(); setTimeout(connect, 1500); };
}

const signed = (n) => (n > 0 ? "+" : "") + n;
function rated(elo) { $("#me").textContent = elo ? `${name} · ${elo}` : name; }
// where the points of a game came from, line by line
function eloBox(e) {
  return `<h2>Elo <b class="${e.change < 0 ? "down" : e.change > 0 ? "up" : ""}">${signed(e.change)}</b></h2>
    <p>${e.held ? `This game was reported as unusual. Its points are added once an admin has cleared it.` : `${e.before} → <b>${e.after}</b> · ${esc(e.title)}`}</p>
    <ul>${e.lines.map(([n, text]) => `<li><b class="${n < 0 ? "down" : n > 0 ? "up" : ""}">${n === null ? "" : signed(n)}</b><span>${esc(text)}</span></li>`).join("")}</ul>`;
}
// the board just before one of the moves
function before(r, k) {
  const cells = Array(r.w * r.h).fill(null);
  for (const a of r.actions.slice(0, k)) for (const [i, n] of a.c || []) cells[i] = n;
  return cells;
}
// under each guess that had a sure square: that square, the numbers that gave it away, and the pattern's name
function showHints(el, e, r, grid) {
  const items = el.querySelectorAll("li");
  // opening a proved mine gets two: why it was a mine, and where to go instead
  const list = e.lines.flatMap(([, , x], n) => (!x ? [] : [...(x.spot === undefined ? [] : [[n, { ...x, mine: false }]]), ...(x.mine ? [[n, x]] : [])]));
  list.forEach(([n, x]) => {
    const cells = before(r, x.k), square = x.mine ? x.i : x.spot, p = Patterns.explain({ w: r.w, h: r.h, cells, square, mine: x.mine }); if (cells[square] !== null) return;
    const close = p.mines.filter((i) => p.clues.some((c) => Math.abs((i % r.w) - (c % r.w)) < 2 && Math.abs(Math.floor(i / r.w) - Math.floor(c / r.w)) < 2));
    // a cut-out of the board around it, at least 7 by 5
    const all = [square, ...p.clues, ...close], span = (v, size, least) => { let a = Math.max(0, Math.min(...v) - 1), b = Math.min(size - 1, Math.max(...v) + 1); while (b - a + 1 < Math.min(least, size)) { if (a > 0) a--; if (b < size - 1 && b - a + 1 < least) b++; } return [a, b]; };
    const [x0, x1] = span(all.map((i) => i % r.w), r.w, 7), [y0, y1] = span(all.map((i) => Math.floor(i / r.w)), r.h, 5), w = x1 - x0 + 1, h = y1 - y0 + 1, view = Board.view(w, h), small = (i) => { const a = (i % r.w) - x0, b = Math.floor(i / r.w) - y0; return a < 0 || b < 0 || a >= w || b >= h ? -1 : b * w + a; };
    for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) view.cells[b * w + a] = cells[(b + y0) * r.w + a + x0];
    close.forEach((i) => view.flags.add(small(i)));
    const box = document.createElement("div"); box.className = "hint";
    box.innerHTML = `<div class="scroll"><div class="frame"><div class="grid"></div></div></div><div><h3>${esc(p.name)}</h3><p>${esc(p.text)}</p><p class="key"><i class="k-${x.mine ? "mine" : "safe"}"></i>${x.mine ? "the mine you opened" : "where you could have gone"}${p.clues.length ? '<i class="k-clue"></i>the numbers that prove it' : ""}${small(x.i) >= 0 && !x.mine ? '<i class="k-took"></i>where you went' : ""}${close.length ? "<br>Flags mark mines you could already know." : ""}</p></div>`;
    items[n].after(box);
    const g = $(".grid", box), mark = (i, cls) => g.children[small(i)]?.classList.add(cls);
    $(".frame", box).style.setProperty("--cell", Math.max(16, Math.min(26, Math.floor((Math.min(el.clientWidth - 40, 330) - 10) / (w + 1.5)))) + "px");
    Board.build(g, view); p.clues.forEach((i) => mark(i, "m-clue")); if (!x.mine) mark(x.i, "m-took"); mark(square, x.mine ? "m-mine" : "m-safe");
    // the same squares light up on the big board when this is how the game ended
    if (grid && x.lost && !x.mine) { p.clues.forEach((i) => grid.children[i].classList.add("m-clue")); grid.children[square].classList.add("m-safe"); }
  });
}
// the admin link, with the number of reports waiting
let admin = false;
function office(is, count = 0) { admin = Boolean(is); const a = $("#office"); a.hidden = !admin; a.textContent = count ? `Admin (${count})` : "Admin"; }
function notice(text, html = "") {
  const el = document.createElement("div"); el.className = "notice"; el.setAttribute("role", "status"); el.textContent = text; el.insertAdjacentHTML("beforeend", html);
  document.body.append(el); fade(el); setTimeout(() => el.remove(), 6000);
}

const seg = (id, options, now) => `<span class="seg" id="${id}">${Object.entries(options).map(([v, label]) => `<button data-v="${v}" aria-pressed="${v === now}">${label}</button>`).join("")}</span>`;
const segClick = (el, choose) => (el.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; [...el.children].forEach((x) => x.setAttribute("aria-pressed", x === b)); choose(b.dataset.v); });
const frame = () => `<div class="frame"><div class="head"><span class="led mines" role="img"></span><button class="smiley" aria-label="New game" title="New game (F2)"></button><span class="led time" role="img"></span></div><div class="grid"></div></div>`;
let cleanup = [];
// things marked "reveal" fade in once, as they come into view
const watcher = new IntersectionObserver((seen) => seen.filter((e) => e.isIntersecting).forEach((e, k) => {
  watcher.unobserve(e.target); e.target.style.transitionDelay = Math.min(k, 5) * 45 + "ms"; e.target.classList.add("seen");
  setTimeout(() => e.target.classList.remove("reveal", "seen"), 700);
}), { rootMargin: "0px 0px -30px" });
const reveal = (root) => root.querySelectorAll(".reveal:not(.seen)").forEach((el) => watcher.observe(el));
const fade = (el) => matchMedia("(prefers-reduced-motion:reduce)").matches || el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); cleanup.push(() => target.removeEventListener(type, fn, options)); };

/* ---------- playing ---------- */
function play(main) {
  const number = (key, label, [lo, hi]) => `<label>${label} <input type="number" name="${key}" min="${lo}" max="${hi}" inputmode="numeric" value="${prefs.custom[key]}"></label>`;
  main.innerHTML = `<div class="row">${seg("level", { ...LEVELS, custom: "Custom" }, prefs.level)}${seg("mode", MODES, prefs.mode)}<label class="switch ranked" title="Off: no Elo, leaderboard or best time" hidden><input type="checkbox" role="switch">Ranked</label></div>
    <form class="row own" hidden>${number("w", "Width", Difficulty.LIMITS.w)}${number("h", "Height", Difficulty.LIMITS.h)}${number("m", "Mines", [1, 1000])}<button class="go">Start</button></form><p class="rating"></p>
    <div class="scroll">${frame()}</div><p class="say" aria-live="polite"></p><section class="elo" aria-live="polite" hidden></section><label class="switch more" hidden><input type="checkbox" role="switch">Advanced stats</label><section class="stats" hidden></section>`;
  const grid = $(".grid", main), box = $(".frame", main), face = $(".smiley", main), panel = $(".stats", main);
  const say = (text, bad) => { const s = $(".say", main); s.innerHTML = text; s.className = "say" + (bad ? " bad" : ""); };
  // the numbers of a finished game stay out of sight until the switch is on; the choice is remembered
  const toggle = $(".more", main), input = $("input", toggle); let round = null;
  const stats = () => { toggle.hidden = !round; if (round && prefs.stats) Stats.show(panel, round); else Stats.hide(panel); };
  input.checked = prefs.stats;
  input.onchange = () => { prefs.stats = input.checked; prefs.save(); stats(); if (prefs.stats) toggle.scrollIntoView({ behavior: "smooth", block: "start" }); };
  let view, n = 0, mineTotal = 0, started = 0, over = false, ready = false, timer;
  let path = [], log = { path: [], actions: [] }; // path: still to send; log: the whole game, for the stats
  const now = () => (started ? Math.round(performance.now() - started) : 0);
  const setFace = (f) => face.style.setProperty("--f", f);
  const counter = () => Led.set($(".mines", main), mineTotal - view.flags.size);
  const clock = (s) => Led.set($(".time", main), s);
  const live = () => view && ready && !over;
  clock(0); Led.set($(".mines", main), 0);

  const fresh = () => {
    sendTaps();
    round = null; stats(); $(".elo", main).hidden = true;
    n++; over = false; started = 0; path = []; log = { path: [], actions: [] }; ready = false; clearInterval(timer); setFace(0); say(""); clock(0);
    send({ t: "new", n, level: prefs.level, mode: prefs.mode, theme: prefs.theme, ranked: prefs.ranked, ...(prefs.level === "custom" && prefs.custom) });
  };
  const flush = () => { if (path.length && live()) send({ t: "path", n, path: path.splice(0, 300) }); };
  const post = (a, i, more) => send({ t: "act", n, a, i, ...(finger && { touch: 1 }), at: now(), path: path.splice(0, 400), ...more });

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

  // every press on the board is noted, also ones that do nothing: this is what gives an auto clicker away
  let taps = [];
  listen(grid, "mousedown", (e) => { if (taps.length < 300) taps.push([Math.round(performance.now()), -1, e.button]); });
  listen(window, "mouseup", (e) => { const t = taps.findLast((x) => x[2] === e.button && x[1] < 0); if (t) t[1] = Math.round(performance.now() - t[0]); });
  const sendTaps = () => { if (taps.length && name && socket?.readyState === 1) send({ t: "taps", taps: taps.splice(0) }); else taps = taps.slice(-100); };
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
  let hold = 0, touch = null, finger = false;
  listen(grid, "pointerdown", (e) => {
    if (e.pointerType === "mouse" || !live()) { finger = false; return; }
    finger = true;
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
  const own = $(".own", main), typed = () => Object.fromEntries(["w", "h", "m"].map((k) => [k, own.elements[k].value]));
  // the rating of what is typed in, before it is even started
  const rate = (b) => {
    const wish = Difficulty.fit(b.w, b.h, b.m), share = wish.m / (wish.w * wish.h);
    $(".rating", main).textContent = `Difficulty: ${Difficulty.text(Difficulty.score(wish.w, wish.h, wish.m))}${prefs.mode === "ng" && share > 0.23 ? ". This crowded, a no-guess board may not exist; you would get a classic one." : ""}`;
  };
  const chosen = () => { own.hidden = prefs.level !== "custom"; if (!own.hidden) rate(typed()); };
  own.oninput = () => rate(typed());
  own.onsubmit = (e) => { e.preventDefault(); prefs.custom = Difficulty.fit(...Object.values(typed())); prefs.save(); for (const k of ["w", "h", "m"]) own.elements[k].value = prefs.custom[k]; document.activeElement.blur(); fresh(); };
  segClick($("#level", main), (v) => { prefs.level = v; prefs.save(); chosen(); fresh(); });
  segClick($("#mode", main), (v) => { prefs.mode = v; prefs.save(); chosen(); fresh(); });
  chosen();
  // guests have nothing to rank, so they do not see the switch
  const ranked = $(".ranked", main), box2 = $("input", ranked); ranked.hidden = !name; box2.checked = prefs.ranked;
  box2.onchange = () => { prefs.ranked = box2.checked; prefs.save(); fresh(); };

  on.new = (m) => {
    if (m.n !== n) return;
    const other = !view || view.w !== m.w || view.h !== m.h; rate({ w: m.w, h: m.h, m: m.mines }); view = Board.view(m.w, m.h); mineTotal = m.mines; ready = true;
    box.style.setProperty("--cell", Board.size(m.w, main.clientWidth) + "px");
    grid.classList.add("live"); Board.build(grid, view); counter(); if (other) fade(box);
  };
  on.nothing = (m) => { if (m.n === n && view) { view.wait.delete(m.i); Board.draw(grid, view); } };
  on.act = (m) => {
    if (m.n !== n) return;
    if (!log.actions.length && performance.now() - started > 600) {
      // the board took a while to make: the clock starts now, as it did on the server
      started = performance.now(); path = path.map((p) => [0, ...p.slice(1)]); log.path = log.path.map((p) => [0, ...p.slice(1)]);
    }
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
    if (over) { const done = { w: view.w, h: view.h, mines: m.mines, won: m.state === "won", ms: m.ms, ...log }, game = n; setTimeout(() => { if (main.isConnected && n === game) { round = done; stats(); } }, 350); }
  };
  on.saved = (m) => {
    const spot = m.n === n && over && $(".say span", main);
    if (spot && !m.failed && !m.casual && $(".elo", main).hidden) { $(".elo", main).innerHTML = "<p>Working out your Elo…</p>"; $(".elo", main).hidden = false; }
    if (spot) spot.innerHTML = m.failed ? " This game could not be saved." : `${m.casual ? " Unranked." : m.low ? ` This board was only ${m.low} 3BV, and times count from ${m.min}.` : view.hit < 0 && !m.ranked ? " Not counted for the leaderboard." : ""} <a href="#/replay/${m.id}">Watch replay</a>`;
  };
  on.elo = (m) => {
    if (!m.held) rated(m.after);
    const el = $(".elo", main); if (m.n !== n || !over) return;
    el.innerHTML = eloBox(m); el.hidden = false; showHints(el, m, { w: view.w, h: view.h, actions: log.actions }, grid); fade(el);
  };
  on.connected = fresh;
  on.auth = () => { ranked.hidden = false; if (!started) fresh(); };
  on.lost = () => { ready = false; clearInterval(timer); say("Connection lost. Reconnecting…", true); };
  const ticker = setInterval(() => { flush(); sendTaps(); }, 1000);
  cleanup.push(() => { sendTaps(); clearInterval(timer); clearInterval(ticker); clearTimeout(hold); });
  play.theme = () => { if (started && !over) send({ t: "theme", n, theme: prefs.theme, at: now() }); else if (ready && !started) fresh(); };
  if (socket?.readyState === 1) fresh();
}

/* ---------- leaderboard and profiles ---------- */
const chip = (id) => { const f = Flairs.BY_ID[id]; return !f ? "" : f.number ? `<i class="flair num" style="--g:${f.number - 1}" role="img" aria-label="Flair ${f.name}" title="${esc(f.how)}"></i>` : `<i class="flair ${f.kind}" title="${esc(`${f.name}: ${f.how}`)}">${esc(f.text)}</i>`; };
const chips = (ids) => (ids?.length ? ` <span class="flairs">${ids.map(chip).join("")}</span>` : "");
const playerLink = (n, flair) => `<a href="#/profile/${encodeURIComponent(n)}">${esc(n)}</a>${chips(flair)}`;
function leaderboard(main, tab) {
  let level = tab === "elo" ? "elo" : LEVELS[prefs.level] ? prefs.level : "beginner"; // custom boards differ too much to rank
  main.innerHTML = `<h1>Leaderboard</h1><div class="row">${seg("level", { ...LEVELS, elo: "Elo" }, level)}${seg("mode", MODES, prefs.mode)}</div><div id="rows"></div>`;
  const ask = () => { $("#mode", main).hidden = level === "elo"; send(level === "elo" ? { t: "ratings" } : { t: "leaderboard", level, mode: prefs.mode }); };
  on.ratings = (m) => {
    if (level !== "elo") return;
    $("#rows", main).innerHTML = `${m.rows.length ? `<table><tr><th>#</th><th>Player</th><th>Elo</th><th>Title</th><th>Best</th></tr>${m.rows.map((r, k) => `<tr><td>${k + 1}</td><td>${playerLink(r.name, r.flair)}</td><td><b>${r.elo}</b></td><td>${esc(r.title)}</td><td>${r.peak}</td></tr>`).join("")}</table>` : "<p>Nobody has a rating yet. Finish a game to get yours.</p>"}
      <div class="how"><h2>How Elo works</h2><p>Everyone starts at 100. Finishing a board gives points, and harder boards give more. Being faster than your rating expects, good efficiency and very difficult boards add to that.</p>
      <p>Easy boards stop giving points as you climb: Beginner at 600, Intermediate at 1200. From there your speed decides how far you get.</p>
      <p>If you die where a square was guaranteed safe, you lose points. If you die on a 50/50 or another forced guess, you lose nothing and keep the points for what you had solved. Guessing and surviving next to a safe square costs a little.</p>
      <p>${m.titles.map(([min, t]) => `${min || 100}: ${esc(t)}`).reverse().join(" · ")}</p></div>`;
    fade($("#rows", main));
  };
  segClick($("#level", main), (v) => { level = v; if (LEVELS[v]) { prefs.level = v; prefs.save(); } ask(); });
  segClick($("#mode", main), (v) => { prefs.mode = v; prefs.save(); ask(); });
  on.leaderboard = (m) => {
    if (m.level !== level || m.mode !== prefs.mode) return;
    $("#rows", main).innerHTML = m.rows.length ? `<table><tr><th>#</th><th>Player</th><th>Time</th><th>3BV/s</th><th>Date</th><th></th></tr>${m.rows.map((r, k) => `<tr><td>${k + 1}</td><td>${playerLink(r.name, r.flair)}</td><td>${secs(r.ms)}</td><td>${(r.bbbv / (r.ms / 1000)).toFixed(2)}</td><td>${day(r.at)}</td><td><button data-pv="${r.id}" aria-expanded="false">Preview</button> <a href="#/replay/${r.id}">Replay</a></td></tr>`).join("")}</table>` : "<p>No times yet. The first one is yours to take.</p>";
    $("#rows", main).insertAdjacentHTML("beforeend", `<p class="say">Only boards of at least ${m.min} 3BV count here.</p>`);
    fade($("#rows", main));
  };
  $("#rows", main).onclick = (e) => {
    const button = e.target.closest("[data-pv]"); if (!button) return;
    const row = button.closest("tr"), open = button.getAttribute("aria-expanded") === "true";
    main.querySelectorAll(".pv").forEach((x) => x.remove()); main.querySelectorAll("[data-pv]").forEach((x) => x.setAttribute("aria-expanded", "false"));
    if (open) return;
    button.setAttribute("aria-expanded", "true");
    row.insertAdjacentHTML("afterend", '<tr class="pv"><td colspan="6"><div></div></td></tr>');
    preview($("div", row.nextElementSibling), button.dataset.pv, true);
  };
  on.connected = ask;
  ask();
}
function profile(main, who) {
  const target = who ? decodeURIComponent(who) : name;
  if (!target) {
    main.innerHTML = `<h1>Sign in</h1><form><input name="name" placeholder="Name" aria-label="Name" autocomplete="username" maxlength="16" required><input name="pass" type="password" placeholder="Password" aria-label="Password" autocomplete="current-password" required><button class="go" value="login">Sign in</button><button value="register">Create account</button></form><p class="say">Please read the <a href="#/rules">rules</a> before you make an account.</p><p class="say bad" aria-live="polite"></p><p class="say">Accounts from the old BVForge work here.</p>`;
    $("form", main).onsubmit = (e) => { e.preventDefault(); const f = e.target; send({ t: e.submitter?.value || "login", name: f.elements.name.value, pass: f.elements.pass.value }); };
    on.error = (m) => ($(".say.bad", main).textContent = m.text);
    return;
  }
  on.error = (m) => (main.innerHTML = `<p>${esc(m.text)}</p>`);
  on.profile = (p) => {
    main.innerHTML = `<h1>${esc(p.name)}<span class="wearing">${chips(p.flairs.worn)}</span></h1><p class="rank"><b>${p.elo}</b> Elo · ${esc(p.title)}${p.peak > p.elo ? ` · best ${p.peak}` : ""}</p><p class="say">Joined ${day(p.joined)}${p.hardest ? ` · Highest difficulty: <b>${Difficulty.text(p.hardest.worth)}</b>` : ""}</p>
      ${p.stats.length ? `<table><tr><th>Board</th><th>Played</th><th>Won</th><th>Best</th></tr>${p.stats.map((s) => `<tr><td>${levelName(s)} · ${MODES[s.mode]}</td><td>${s.played}</td><td>${s.won}</td><td>${s.best ? secs(s.best) : "—"}</td></tr>`).join("")}</table>` : "<p>No games yet.</p>"}
      <h2>Flairs <small>${Object.keys(p.flairs.got).length} of ${Flairs.LIST.length}</small></h2><p class="say">${p.name === name ? `Click the ones you want next to your name, up to ${Flairs.MAX}. Hover or tap one to see how to get it.` : "Hover or tap one to see how to get it."}</p>
      <div class="case">${Flairs.LIST.map((f) => { const has = p.flairs.got[f.id], mine = p.name === name && has; return `<${mine ? `button data-flair="${f.id}" aria-pressed="${p.flairs.worn.includes(f.id)}"` : "div"} tabindex="0" class="slotf${has ? "" : " locked"}" data-say="${esc(f.how)}${has ? ` (got it ${day(has)})` : ""}">${chip(f.id)}<span>${f.number ? `Found a ${f.number}` : esc(f.name)}</span></${mine ? "button" : "div"}>`; }).join("")}</div>
      ${p.hardest ? `<h2>Hardest win</h2><div class="cards bests"><article class="reveal${p.hardest.w > 16 ? " wide" : ""}"><h3>${Difficulty.text(p.hardest.worth)} <b>${secs(p.hardest.ms)}</b></h3><p>${levelName(p.hardest)} · ${MODES[p.hardest.mode]}</p><div class="slot" data-run="${p.hardest.id}"></div><a href="#/replay/${p.hardest.id}">Full replay and stats</a></article></div>` : ""}
      ${p.stats.some((s) => s.run) ? `<h2>Personal bests</h2><div class="cards bests">${p.stats.filter((s) => s.run).map((s) => `<article class="reveal${s.level === "expert" ? " wide" : ""}"><h3>${LEVELS[s.level]} · ${MODES[s.mode]} <b>${secs(s.best)}</b></h3><div class="slot" data-run="${s.run}"></div><a href="#/replay/${s.run}">Full replay and stats</a></article>`).join("")}</div>` : ""}
      ${p.runs.length ? `<h2>Recent games</h2><table class="reveal"><tr><th>Board</th><th>Result</th><th>Elo</th><th>Date</th><th></th></tr>${p.runs.map((r) => `<tr><td>${levelName(r)} · ${MODES[r.mode]}</td><td>${r.won ? secs(r.ms) : "Lost"}</td><td>${r.casual ? "Unranked" : r.elo === null ? "—" : `<b class="${r.elo < 0 ? "down" : r.elo > 0 ? "up" : ""}">${signed(r.elo)}</b>`}</td><td>${day(r.at)}</td><td><a href="#/replay/${r.id}">Replay</a></td></tr>`).join("")}</table>` : ""}
      ${p.name === name ? '<button id="out">Sign out</button>' : admin ? `<a href="#/admin/${encodeURIComponent(p.name)}">${p.banned ? "Banned. Manage" : "Ban or manage"} in Admin</a>` : ""}`;
    fade(main); reveal(main);
    let worn = p.flairs.worn;
    $(".case", main).onclick = (e) => { const id = e.target.closest("[data-flair]")?.dataset.flair; if (id) send({ t: "wear", ids: worn.includes(id) ? worn.filter((x) => x !== id) : [...worn, id].slice(-Flairs.MAX) }); };
    on.worn = (m) => { worn = m.ids; $(".wearing", main).innerHTML = chips(worn); main.querySelectorAll("[data-flair]").forEach((b) => b.setAttribute("aria-pressed", worn.includes(b.dataset.flair))); };
    // each board loads when it comes near the screen
    const near = new IntersectionObserver((seen) => seen.filter((e) => e.isIntersecting).forEach((e) => { near.unobserve(e.target); preview(e.target, e.target.dataset.run); }), { rootMargin: "200px" });
    main.querySelectorAll(".slot").forEach((el) => near.observe(el)); cleanup.push(() => near.disconnect());
    const out = $("#out", main); if (out) out.onclick = () => send({ t: "logout", token: prefs.token });
  };
  on.connected = () => send({ t: "profile", name: target });
  send({ t: "profile", name: target });
}

/* ---------- replays ---------- */
const CURSOR = '<svg class="cursor" viewBox="0 0 12 18"><path d="M0 0v14l3.500-3 2.500 6 3-1.300-2.500-5.700H11z" fill="#fff" stroke="#000"/></svg>';
let playing = null; // only one replay runs at a time
// draws a replay that can be played. small: for previews; it shows the finished board until someone presses play
function player(el, r, small) {
  el.innerHTML = `<div class="scroll"><div class="theatre"><div class="stagebox">${frame()}${CURSOR}</div></div></div>
    <div class="row"><button class="pp">Play</button><input class="seek" type="range" min="0" aria-label="Position">${small ? "" : '<select class="speed" aria-label="Speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>'}</div>`;
  const theatre = $(".theatre", el), grid = $(".grid", el), cursor = $(".cursor", el), face = $(".smiley", el), seek = $(".seek", el), button = $(".pp", el), speed = $(".speed", el);
  const end = Math.max(r.ms, r.actions.at(-1)?.t || 0, r.path.at(-1)?.[0] || 0);
  seek.max = end; face.tabIndex = -1;
  const size = small ? Math.max(8, Math.min(20, Math.floor((el.clientWidth - 40) / (r.w + 1.5)))) : Board.size(r.w, el.clientWidth - 40);
  $(".frame", el).style.setProperty("--cell", size + "px");
  theatre.classList.toggle("small", Boolean(small));
  let view, next, at = 0, running = false, last = null, frameId, ended = false;
  const reset = () => { view = Board.view(r.w, r.h); next = 0; ended = false; Board.build(grid, view); };
  const show = (animate) => {
    // the board as it was, in the theme the player had on at that moment
    theatre.dataset.theme = r.themes.filter(([t]) => t <= at).at(-1)?.[1] || r.themes[0][1];
    const fresh = [];
    while (next < r.actions.length && r.actions[next].t <= at) { fresh.push(r.actions[next]); Board.apply(view, r.actions[next++]); }
    const done = next === r.actions.length && at >= r.ms, finish = done && !ended;
    if (finish) { ended = true; view.mines = r.mines; if (r.won) r.mines.forEach((i) => view.flags.add(i)); }
    if (fresh.length || finish) Board.draw(grid, view);
    if (animate) fresh.filter((a) => a !== r.actions.at(-1)).forEach((a) => { Fx.play(grid, view, a, "playing"); Sound.play(a, "playing"); });
    if (animate && finish) { const a = r.actions.at(-1), state = r.won ? "won" : "lost"; Fx.play(grid, view, a, state); Sound.play(a, state); }
    face.style.setProperty("--f", done ? (r.won ? 3 : 2) : 0);
    Led.set($(".mines", el), r.mines.length - view.flags.size);
    Led.set($(".time", el), Math.min(at, r.ms) / 1000);
    // the cursor, between the two samples around this moment
    let lo = 0, hi = r.path.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (r.path[mid][0] <= at) lo = mid; else hi = mid - 1; }
    const a = r.path[lo], b = r.path[lo + 1] || a;
    cursor.toggleAttribute("hidden", !a || (small && done && !running));
    if (a) {
      const k = b[0] > a[0] ? Math.max(0, Math.min(1, (at - a[0]) / (b[0] - a[0]))) : 0, x = a[1] + (b[1] - a[1]) * k, y = a[2] + (b[2] - a[2]) * k;
      const box = $(".stagebox", el).getBoundingClientRect(), g = grid.getBoundingClientRect();
      cursor.style.transform = `translate(${g.left - box.left + grid.clientLeft + x * size}px,${g.top - box.top + grid.clientTop + y * size}px)`;
      cursor.classList.toggle("down", Boolean(a[3]));
      const inside = x >= 0 && y >= 0 && x < r.w && y < r.h;
      Board.press(grid, view, a[3] && inside && at < r.ms ? Math.floor(y) * r.w + Math.floor(x) : null);
    }
    seek.value = at;
  };
  const label = () => (button.textContent = running ? "Pause" : at >= end ? "Play again" : "Play");
  const tick = (time) => {
    if (!el.isConnected || !running) return;
    if (last !== null) at = Math.min(end, at + (time - last) * Number(speed?.value || 1));
    last = time; show(true);
    if (at >= end) return pause();
    frameId = requestAnimationFrame(tick);
  };
  const jump = (t) => { at = Math.min(end, t); reset(); show(); label(); };
  const pause = () => { running = false; cancelAnimationFrame(frameId); if (playing === pause) playing = null; label(); };
  const start = () => { if (at >= end) jump(0); if (playing && playing !== pause) playing(); playing = pause; running = true; last = null; label(); frameId = requestAnimationFrame(tick); };
  button.onclick = () => (running ? pause() : start());
  seek.oninput = () => jump(Number(seek.value));
  cleanup.push(pause);
  jump(small ? end : 0); if (small) button.textContent = "Play"; else start();
  return { jump: (t) => { pause(); jump(t); } };
}
// a small replay inside another page
function preview(el, id, auto) {
  getReplay(id).then((r) => { if (!el.isConnected) return; player(el, r, true); fade(el); if (auto) $(".pp", el).click(); },
    (text) => { if (el.isConnected) el.innerHTML = `<p>${esc(text)}</p>`; });
}
function replay(main, id) {
  const load = () => getReplay(id).then((r) => {
    if (!main.isConnected) return;
    main.innerHTML = `<p>${playerLink(r.name, r.flair)} · ${levelName({ ...r, m: r.mines.length })} · ${MODES[r.mode]} · ${r.won ? secs(r.ms) : "Lost"} · ${day(r.at)}</p><div class="show"></div>${r.elo ? `<section class="elo">${eloBox(r.elo)}</section>` : ""}<section class="stats" hidden></section>`;
    const p = player($(".show", main), r); if (r.elo) showHints($(".elo", main), r.elo, r);
    Stats.show($(".stats", main), r, (t) => { p.jump(t); $(".show", main).scrollIntoView({ behavior: "smooth", block: "start" }); });
    fade(main);
  }, (text) => (main.innerHTML = `<p>${esc(text)}</p>`));
  on.connected = () => { if (!$(".show", main)) load(); };
  load();
}

function adminPage(main, who) {
  if (!admin) { main.innerHTML = "<p>Only admins can see this page.</p>"; on.auth = render; return; }
  main.innerHTML = `<h1>Admin</h1>
    <form class="row own ban"><input name="name" placeholder="Player" aria-label="Player" maxlength="16" required value="${esc(who ? decodeURIComponent(who) : "")}"><input name="reason" placeholder="Reason (the player sees it)" aria-label="Reason" maxlength="120">
      <select name="days" aria-label="How long"><option value="0">Forever</option><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select><button class="go" value="admin_ban">Ban</button><button value="admin_unban">Unban</button></form>
    <p class="say" aria-live="polite"></p><div class="lists"></div>`;
  const form = $("form", main), say = (text, bad) => { const s = $(".say", main); s.textContent = text; s.className = "say" + (bad ? " bad" : ""); };
  let done = "";
  form.onsubmit = (e) => {
    e.preventDefault(); const f = form.elements, t = e.submitter?.value || "admin_ban", player = f.name.value.trim();
    if (t === "admin_ban" && !confirm(`Ban ${player}${f.days.value === "0" ? " forever" : ` for ${f.days.selectedOptions[0].text}`}? They are signed out and leave the leaderboard.`)) return;
    done = `${player} is ${t === "admin_ban" ? "banned" : "no longer banned"}.`; send({ t, name: player, reason: f.reason.value, days: Number(f.days.value) });
  };
  on.error = (m) => { done = ""; say(m.text, true); };
  on.admin = (m) => {
    office(true, m.reports.length); say(done); done = "";
    $(".lists", main).innerHTML = `<h2>Reports</h2><p class="say">Signs of a program playing. They are hints, not proof: watch the replay before you ban. A reported time stays off the leaderboard until you dismiss the report.</p>
      ${m.reports.length ? m.reports.map((r) => `<article class="report"><h3>${playerLink(r.name, r.run?.flair)} <small>${new Date(r.at).toLocaleString()}</small></h3>
        <p>${r.run ? `${levelName(r.run)} · ${MODES[r.run.mode]} · ${r.run.won ? secs(r.run.ms) : "Lost"}` : r.alone ? "A game that was left before the end, so there is no replay" : "Game no longer saved"}${r.touch ? " · says it is a touch screen" : ""}</p><ul>${r.reasons.map((x) => `<li>${esc(x.text)}</li>`).join("")}</ul>
        ${r.run ? `<button data-pv="${r.id}">Watch</button>` : ""} <button data-ban="${esc(r.name)}">Ban…</button> <button data-drop="${r.id}">Dismiss</button><div class="slot"></div></article>`).join("") : "<p>Nothing suspicious.</p>"}
      <h2>Banned players</h2>${m.banned.length ? `<table><tr><th>Player</th><th>Until</th><th>Reason</th><th>By</th><th></th></tr>${m.banned.map((b) => `<tr><td>${playerLink(b.name)}</td><td>${b.until > Date.now() + 50 * 365 * 864e5 ? "Forever" : day(b.until)}</td><td>${esc(b.reason)}</td><td>${esc(b.by)}</td><td><button data-unban="${esc(b.name)}">Unban</button></td></tr>`).join("")}</table>` : "<p>Nobody is banned.</p>"}`;
  };
  $(".lists", main).onclick = (e) => {
    const d = e.target.dataset;
    if (d.pv) { const slot = $(".slot", e.target.closest("article")); slot.innerHTML ? slot.replaceChildren() : preview(slot, d.pv, true); }
    if (d.ban) { form.elements.name.value = d.ban; form.elements.reason.value ||= "Cheating"; form.scrollIntoView({ behavior: "smooth", block: "center" }); form.elements.reason.focus({ preventScroll: true }); }
    if (d.drop) send({ t: "admin_dismiss", id: Number(d.drop) });
    if (d.unban) { done = `${d.unban} is no longer banned.`; send({ t: "admin_unban", name: d.unban }); }
  };
  on.alert = on.connected = on.auth = () => send({ t: "admin" });
  send({ t: "admin" });
}

function rules(main) {
  const part = (title, items) => `<article class="reveal"><h2>${title}</h2><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></article>`;
  main.innerHTML = `<h1>Rules</h1><div class="rules">
    ${part("Fair play", ["Play with your own hands. No bots, solvers, auto clickers or macros.", "Do not change the page or send fake moves to get a better time or more Elo.", "Do not play on someone else's account, or let someone else set times on yours.", "Found a bug that gives an advantage? Tell an admin instead of using it."])}
    ${part("Accounts", ["One account per person. The site allows one for each network.", "Pick a decent name: nothing hateful or sexual, and do not pretend to be someone else.", "Keep your password to yourself. No admin will ever ask for it."])}
    ${part("Leaderboard and Elo", ["A time counts from 5 3BV on Beginner, 30 on Intermediate and 100 on Expert.", "Custom boards are not on the leaderboard, but they do give Elo and can be your hardest win.", 'Turn <b>Ranked</b> off to play without Elo, leaderboard or best times. It is set when a game starts, and turning it off or on starts a new one.', 'How points work is explained under <a href="#/leaderboard/elo">Elo</a>.'])}
    ${part("If you break them", ["Unusual games are reported to an admin automatically. A report is not a ban: a person watches the replay first.", "While a game is reported, its time stays off the leaderboard and its Elo waits.", "Cheating can get you banned, for a while or forever. A banned account is signed out and leaves the leaderboard.", "Do not make a new account to get around a ban."])}
    ${part("How to play", ["Open every square that has no mine. A number tells how many mines touch that square.", "<b>Left click</b> opens, <b>right click</b> places a flag. On a phone, tap to open and hold to flag.", "Click a number that has all its flags to open the squares around it. Both buttons or the middle button work too.", "<b>No guess</b> boards can always be solved by logic. <b>Classic</b> boards are random: only your first square is sure to be safe.", "The smiley or <b>F2</b> starts a new game."])}
  </div>`;
  reveal(main);
}
function credits(main) {
  main.innerHTML = `<h1>Credits</h1><p>Numbers from Minesweeper graphics by <a href="https://commons.wikimedia.org/wiki/File:Minesweeper_1.svg">Kazukiokumura</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, recoloured for the dark theme and shared under the same licence.</p><p>Font: Tektur, <a href="https://openfontlicense.org">SIL Open Font License</a>.</p>`;
}

function render() {
  cleanup.splice(0).forEach((f) => f()); on = {}; play.theme = null;
  const [page, arg] = location.hash.replace(/^#\/?/, "").split("/");
  const view = document.createElement("div");
  $("main").replaceChildren(view); scrollTo({ top: 0, behavior: "instant" });
  ({ leaderboard, profile, replay, rules, credits, admin: adminPage }[page] || play)(view, arg); fade(view);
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
