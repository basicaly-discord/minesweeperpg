"use strict";
// Board movement: short, smooth and in place. Squares press flat, flags fade in, openings spread in quick waves.
// Only for show. A square's real state changes at once; at most its cover is lifted a moment later.
const Fx = (() => {
  const LEVELS = { full: "Full", calm: "Calm (no red flash)", off: "Off" };
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  const saved = store.get("ms_fx"), art = store.get("ms_art");
  const cfg = { level: Object.hasOwn(LEVELS, saved || "") ? saved : still ? "off" : "full", art: Object.hasOwn(BoardArt.SETS, art || "") ? art : "classic" };
  const apply = () => { document.body.dataset.fx = cfg.level; document.body.dataset.art = cfg.art; };
  const set = (k, v) => { cfg[k] = v; store.set(k === "art" ? "ms_art" : "ms_fx", v); apply(); };
  let pressed = -1, turn = 0;
  // animate() survives the board being redrawn, which changing classes would not
  const move = (el, frames, ms, more) => el?.animate?.(frames, { duration: ms, easing: "ease-out", ...more });
  const grow = (el) => move(el, [{ opacity: 0.3, transform: "scale(.82)" }, { opacity: 1, transform: "none" }], 130);
  const distance = (a, b, w) => Math.hypot((a % w) - (b % w), Math.floor(a / w) - Math.floor(b / w));

  // keeps the cover on some squares and lifts it group by group
  function uncover(groups, each) {
    const mine = turn;
    for (const [wait, cells] of groups) {
      if (!wait) { each(cells); continue; }
      cells.forEach((c) => c.classList.add("late"));
      setTimeout(() => { cells.forEach((c) => c.classList.remove("late")); if (mine === turn) each(cells); }, wait);
    }
  }

  function press(i) { pressed = i; }
  function flag(el, on) { if (cfg.level !== "off" && on) grow(el); }
  function opened(list, w, cells) {
    if (cfg.level === "off" || !list.length) return;
    const from = pressed >= 0 ? pressed : list[0][0], waves = new Map();
    for (const [i] of list) {
      const n = Math.floor(Math.max(Math.abs((i % w) - (from % w)), Math.abs(Math.floor(i / w) - Math.floor(from / w))) / 2);
      (waves.get(n) || waves.set(n, []).get(n)).push(cells[i]);
    }
    const step = Math.min(60, 240 / Math.max(1, ...waves.keys()));
    // fresh squares start light and settle
    uncover([...waves].map(([n, group]) => [n * step, group]), (group) => group.forEach((c) => move(c, [{ filter: "brightness(1.13)" }, { filter: "none" }], 200)));
  }
  function boom(i, w, cells, lost) {
    const hit = cells[i];
    if (cfg.level === "off" || !hit) return;
    turn++;
    if (cfg.level === "full") {
      // swell away from the edge of the board, so it never gets scrollbars
      const x = i % w, y = Math.floor(i / w), h = Math.ceil(cells.length / w), side = (n, size) => (n === 0 ? "0%" : n === size - 1 ? "100%" : "50%");
      const origin = `${side(x, w)} ${side(y, h)}`;
      move(hit, [{ transform: "scale(.6)", opacity: 0.4, zIndex: 3, transformOrigin: origin }, { transform: "scale(1.3)", opacity: 1, zIndex: 3, transformOrigin: origin, offset: 0.45 }, { transform: "none", opacity: 1, zIndex: 3, transformOrigin: origin }], 260);
      if (cells.length <= 1000) for (let n = 0; n < cells.length; n++) {
        if (n !== i) move(cells[n], [{ boxShadow: "inset 0 0 0 99px rgba(255,40,40,0)" }, { boxShadow: "inset 0 0 0 99px rgba(255,40,40,.17)", offset: 0.25 }, { boxShadow: "inset 0 0 0 99px rgba(255,40,40,0)" }], 620, { delay: distance(n, i, w) * 24 });
      }
    }
    if (!lost) return;
    // the other mines show up quickly, nearest first
    const mines = [...cells].filter((c) => c !== hit && (c.classList.contains("mine") || c.classList.contains("wrong"))).map((c) => Number(c.dataset.i));
    mines.sort((a, b) => distance(a, i, w) - distance(b, i, w));
    uncover(mines.map((m, n) => [160 + (n * 380) / Math.max(1, mines.length), [cells[m]]]), (group) => group.forEach(grow));
  }
  // the last mines get their flags one by one
  function win(w, cells) {
    if (cfg.level === "off") return;
    turn++;
    const flags = [...cells].filter((c) => c.classList.contains("flag"));
    uncover(flags.map((c, n) => [(n + 1) * Math.min(40, 500 / Math.max(1, flags.length)), [c]]), (group) => group.forEach(grow));
  }
  return { LEVELS, cfg, set, apply, press, flag, opened, boom, win };
})();
Fx.apply();
