"use strict";
// Movement on the board. It is only for show: squares change state at once and never wait for an animation.
const Fx = (() => {
  const LEVELS = { full: "Full", calm: "Calm (no shaking or particles)", off: "Off" }, ARTS = { sharp: "Sharp", pixel: "Pixel" };
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  const pick = (key, list, fallback) => (Object.hasOwn(list, store.get(key) || "") ? store.get(key) : fallback);
  const cfg = { level: pick("ms_fx", LEVELS, still ? "off" : "full"), art: pick("ms_art", ARTS, "sharp") };
  const apply = () => { document.body.dataset.fx = cfg.level; document.body.dataset.art = cfg.art; };
  const set = (k, v) => { cfg[k] = v; store.set(k === "art" ? "ms_art" : "ms_fx", v); apply(); };
  let canvas, pen, bits = [], frame = 0, last = 0, pressed = -1;

  function animate(el, name, delay = 0) {
    if (!el || cfg.level === "off") return;
    el.classList.remove("fx-bob", "fx-pop", "fx-flag", "fx-mine", "fx-wave");
    void el.offsetWidth; // restart when the same square moves twice in a row
    el.style.setProperty("--wait", delay + "ms"); el.classList.add(name);
  }
  document.addEventListener("animationend", (e) => { if (/^fx-/.test(e.animationName)) { e.target.classList.remove(e.animationName); e.target.style.removeProperty("--wait"); } });

  function burst(x, y, n, o) {
    if (cfg.level !== "full") return;
    for (let i = 0; i < n && bits.length < 420; i++) {
      const a = (o.from ?? 0) + Math.random() * (o.arc ?? Math.PI * 2), s = o.speed * (0.35 + Math.random() * 0.65);
      bits.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: o.gravity, size: o.size * (0.5 + Math.random() * 0.7), life: 0, max: o.life * (0.6 + Math.random() * 0.5), color: o.colors[i % o.colors.length], spin: Math.random() * 6, turn: (Math.random() - 0.5) * 14 });
    }
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(draw); }
  }
  function draw(now) {
    if (!canvas) { canvas = document.createElement("canvas"); canvas.id = "fx"; canvas.setAttribute("aria-hidden", "true"); document.body.appendChild(canvas); pen = canvas.getContext("2d"); }
    const dpr = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight, dt = Math.min(0.04, (now - last) / 1000); last = now;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0); pen.clearRect(0, 0, w, h);
    bits = bits.filter((b) => (b.life += dt) < b.max);
    for (const b of bits) {
      b.vy += b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.spin += b.turn * dt;
      pen.save(); pen.translate(b.x, b.y); pen.rotate(b.spin); pen.globalAlpha = 1 - (b.life / b.max) ** 2; pen.fillStyle = b.color; pen.fillRect(-b.size / 2, -b.size / 2, b.size, b.size * 0.7); pen.restore();
    }
    frame = bits.length ? requestAnimationFrame(draw) : 0;
    if (!frame) pen.clearRect(0, 0, w, h);
  }
  const centre = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; };
  const color = (name) => getComputedStyle(document.body).getPropertyValue(name).trim() || "#999";
  const far = (a, b, w) => Math.hypot((a % w) - (b % w), Math.floor(a / w) - Math.floor(b / w));

  function press(i, el) { pressed = i; animate(el, "fx-bob"); }
  function flag(el, on) { animate(el, on ? "fx-flag" : "fx-bob"); }
  function opened(list, w, cells) {
    if (cfg.level === "off" || !list.length) return;
    const from = pressed >= 0 ? pressed : list[0][0];
    for (const [i] of list) if (i !== from || list.length > 1) animate(cells[i], "fx-pop", Math.min(150, far(i, from, w) * 16));
    if (list.length < 4 || cfg.level !== "full") return;
    const colors = [color("--cover"), color("--hi"), color("--lo")];
    for (const [i] of list.slice(0, 26)) { const [x, y, size] = centre(cells[i]); burst(x, y, 2, { colors, speed: 130, gravity: 620, size: size * 0.2, life: 0.5, from: -Math.PI, arc: Math.PI }); }
  }
  function boom(i, w, cells, lost) {
    if (cfg.level === "off" || !cells[i]) return;
    const [x, y, size] = centre(cells[i]);
    if (lost) for (const c of cells) if (c.classList.contains("mine") || c.classList.contains("wrong")) animate(c, "fx-mine", Math.min(700, far(Number(c.dataset.i), i, w) * 38));
    animate(cells[i], "fx-mine");
    burst(x, y, 70, { colors: ["#ffd23f", "#ff7a1a", "#e02b20", "#3a3a3a", "#8a8a8a"], speed: 430, gravity: 520, size: size * 0.3, life: 0.95 });
    if (cfg.level === "full") { const g = document.getElementById("game"); g.classList.remove("fx-shake"); void g.offsetWidth; g.classList.add("fx-shake"); }
  }
  function win(w, cells) {
    if (cfg.level === "off") return;
    for (const c of cells) { const i = Number(c.dataset.i); animate(c, "fx-wave", ((i % w) + Math.floor(i / w)) * 16); }
    const r = document.getElementById("board").getBoundingClientRect(), colors = ["#e02b20", "#2f6cb3", "#3f9a48", "#ffd23f", "#8a49b8", "#ff8a1f"];
    for (const x of [r.left, r.right]) burst(x, Math.min(r.bottom, innerHeight - 20), 75, { colors, speed: 720, gravity: 640, size: 10, life: 2, from: x === r.left ? -1.35 : -2.05, arc: 0.55 });
  }
  return { LEVELS, ARTS, cfg, set, apply, press, flag, opened, boom, win };
})();
Fx.apply();
