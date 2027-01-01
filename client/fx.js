"use strict";
// Board movement, done like an old arcade game: a few hard frames, square pixels, no easing and no tumbling confetti.
// Only for show. A square's real state changes at once; at most its cover is lifted a moment later.
const Fx = (() => {
  const LEVELS = { full: "Full", calm: "Calm (no blasts or shaking)", off: "Off" };
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  const saved = store.get("ms_fx"), art = store.get("ms_art");
  const cfg = { level: Object.hasOwn(LEVELS, saved || "") ? saved : still ? "off" : "full", art: Object.hasOwn(BoardArt.SETS, art || "") ? art : "sharp" };
  const apply = () => { document.body.dataset.fx = cfg.level; document.body.dataset.art = cfg.art; };
  const set = (k, v) => { cfg[k] = v; store.set(k === "art" ? "ms_art" : "ms_fx", v); apply(); };
  const FRAME = 1000 / 24;
  let canvas, pen, blasts = [], chips = [], timer = 0, last = 0, pressed = -1, turn = 0;

  function play(el, name) {
    if (!el || cfg.level === "off") return;
    el.classList.remove("fx-bob", "fx-flag"); void el.offsetWidth; // restart when the same square moves twice
    el.classList.add(name);
  }
  document.addEventListener("animationend", (e) => { if (/^fx-/.test(e.animationName)) e.target.classList.remove(e.animationName); });

  // keeps the cover on some squares and lifts it ring by ring
  function uncover(groups, step, each) {
    const mine = turn;
    for (const [n, cells] of groups) {
      if (!n) { each?.(cells, n); continue; }
      cells.forEach((c) => c.classList.add("late"));
      setTimeout(() => { cells.forEach((c) => c.classList.remove("late")); if (mine === turn) each?.(cells, n); }, n * step);
    }
  }
  const rings = (list, from, w, cells) => { const g = new Map(); for (const i of list) { const d = Math.max(Math.abs((i % w) - (from % w)), Math.abs(Math.floor(i / w) - Math.floor(from / w))); (g.get(d) || g.set(d, []).get(d)).push(cells[i]); } return g; };

  function tick(now) {
    if (!canvas) { canvas = document.createElement("canvas"); canvas.id = "fx"; canvas.setAttribute("aria-hidden", "true"); document.body.appendChild(canvas); pen = canvas.getContext("2d"); }
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) { canvas.width = innerWidth; canvas.height = innerHeight; }
    pen.clearRect(0, 0, canvas.width, canvas.height);
    // drawn on every screen refresh so blasts stay on their squares, but the picture only changes 24 times a second
    const step = now - last >= FRAME;
    if (step) { last = now; for (const b of blasts) b.f++; for (const c of chips) { c.life--; c.vy += c.px * 0.55; c.x += c.vx; c.y += c.vy; } }
    blasts = blasts.filter((b) => b.f < 9 && b.el.isConnected); chips = chips.filter((c) => c.life > 0);
    for (const b of blasts) drawBlast(b);
    for (const c of chips) { pen.fillStyle = c.color; pen.fillRect(Math.round(c.x / c.px) * c.px, Math.round(c.y / c.px) * c.px, c.px, c.px); }
    timer = blasts.length || chips.length ? requestAnimationFrame(tick) : 0;
  }
  const start = () => { if (!timer) { last = performance.now(); timer = requestAnimationFrame(tick); } };
  // a fireball made of square pixels: it swells for three frames, then breaks up into smoke
  const HEAT = [["#fff", "#fff3a0"], ["#fff3a0", "#ffd02e"], ["#ffd02e", "#ff8a1a"], ["#ff8a1a", "#e0401a"], ["#e0401a", "#7a2a1a"], ["#7a2a1a", "#4a4643"], ["#5c5853", "#45423f"], ["#5c5853", "#3a3836"], ["#4a4643", "#3a3836"]];
  function drawBlast(b) {
    // the result panel can move the board mid-blast, so the blast follows its square
    const { x: cx, y: cy, px } = spot(b.el), size = [3, 6, 8, 9, 10, 10, 11, 11, 12][b.f] * b.scale, gaps = [0, 0, 0, 0.06, 0.2, 0.42, 0.64, 0.8, 0.92][b.f], n = Math.ceil(size);
    for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) {
      const noise = b.noise[((y + 16) * 33 + x + 16) % b.noise.length], d = Math.hypot(x, y) / size;
      if (d > 0.72 + noise * 0.3 || noise < gaps) continue;
      pen.fillStyle = HEAT[b.f][d + noise * 0.25 > 0.62 ? 1 : 0];
      pen.fillRect(cx + x * px, cy + (y - Math.max(0, b.f - 4)) * px, px, px);
    }
  }
  const spot = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), px: Math.max(2, Math.round(r.width / 14)) }; };
  function blast(el, scale = 1) { blasts.push({ el, scale, f: 0, noise: Array.from({ length: 1089 }, Math.random) }); start(); }
  function dirt(el, n) {
    const s = spot(el), css = getComputedStyle(document.body), colors = ["--lo", "--cover", "--line"].map((v) => css.getPropertyValue(v).trim() || "#888");
    for (let i = 0; i < n; i++) chips.push({ ...s, vx: (i - (n - 1) / 2) * s.px * 0.7, vy: -s.px * (1.5 + Math.random() * 1.3), life: 9, color: colors[i % 3] });
    start();
  }

  function press(i, el) { pressed = i; play(el, "fx-bob"); }
  function flag(el, on) { play(el, on ? "fx-flag" : "fx-bob"); }
  function opened(list, w, cells) {
    if (cfg.level === "off" || !list.length) return;
    const from = pressed >= 0 ? pressed : list[0][0], g = rings(list.map(([i]) => i), from, w, cells), last = Math.max(...g.keys());
    if (list.length > 1) uncover(g, Math.min(16, 110 / Math.max(1, last)));
    if (cfg.level === "full" && list.length === 1) dirt(cells[list[0][0]], 4);
  }
  function boom(i, w, cells, lost) {
    if (cfg.level === "off" || !cells[i]) return;
    turn++;
    if (cfg.level === "full") { blast(cells[i], 1.25); const g = document.getElementById("game"); g.classList.remove("fx-jolt"); void g.offsetWidth; g.classList.add("fx-jolt"); }
    if (!lost) return;
    // the rest go off one after another, nearest first
    const mines = [...cells].filter((c) => c !== cells[i] && (c.classList.contains("mine") || c.classList.contains("wrong"))).map((c) => Number(c.dataset.i));
    mines.sort((a, b) => Math.hypot((a % w) - (i % w), Math.floor(a / w) - Math.floor(i / w)) - Math.hypot((b % w) - (i % w), Math.floor(b / w) - Math.floor(i / w)));
    uncover(mines.map((m, n) => [n + 1, [cells[m]]]), Math.min(55, 900 / Math.max(1, mines.length)), (group, n) => { if (cfg.level === "full" && n <= 14) blast(group[0], 0.5); });
  }
  // the last mines get their flags one by one, and the clock blinks
  function win(w, cells) {
    if (cfg.level === "off") return;
    turn++;
    const flags = [...cells].filter((c) => c.classList.contains("flag"));
    uncover(flags.map((c, n) => [n + 1, [c]]), Math.min(45, 700 / Math.max(1, flags.length)), (group) => play(group[0], "fx-flag"));
    const led = document.getElementById("time"); led.classList.remove("fx-blink"); void led.offsetWidth; led.classList.add("fx-blink");
  }
  return { LEVELS, cfg, set, apply, press, flag, opened, boom, win };
})();
Fx.apply();
