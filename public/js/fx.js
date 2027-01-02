"use strict";
// Small board animations, for play and replays. Only for show: the squares have already changed.
const Fx = (() => {
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  const move = (el, frames, ms, delay = 0) => el?.animate(frames, { duration: ms, delay, easing: "ease-out", fill: "backwards" });
  const pop = (el, delay) => move(el, [{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.18)", opacity: 1, offset: 0.6 }, { transform: "none" }], 220, delay);
  const far = (i, j, w) => Math.max(Math.abs((i % w) - (j % w)), Math.abs(((i / w) | 0) - ((j / w) | 0)));

  const distance = (i, j, w) => Math.hypot((i % w) - (j % w), ((i / w) | 0) - ((j / w) | 0));
  const fade = (el, delay = 0) => move(el, [{ transform: "scale(1.25)", opacity: 0.15 }, { transform: "none", opacity: 1 }], 160, delay);

  // grid: the board; a: one action as the server reported it; state: "won", "lost" or "playing"
  function play(grid, view, a, state) {
    if (still.matches) return;
    const cells = grid.children, w = view.w;
    if (a.a === "f" && a.on) fade(cells[a.i]);
    // new squares start light and settle, spreading out from the click
    if (state !== "won") for (const [i] of a.c || []) move(cells[i], [{ filter: "brightness(1.35)" }, { filter: "none" }], 240, Math.min(260, distance(i, a.i, w) * 22));
    if (state === "playing") return;
    const from = state === "lost" ? a.hit : a.i, ring = (i) => Math.min(800, distance(i, from, w) * 55);
    if (state === "won") {
      [...cells].forEach((c, i) => move(c, [{ filter: "none", transform: "none", zIndex: 2 }, { filter: "brightness(1.8)", transform: "scale(1.14)", zIndex: 2 }, { filter: "none", transform: "none", zIndex: 2 }], 320, ring(i)));
      for (const m of view.mines || []) fade(cells[m], ring(m));
    } else {
      [...cells].forEach((c, i) => move(c, [{ boxShadow: "inset 0 0 0 99px rgba(235,50,50,0)" }, { boxShadow: "inset 0 0 0 99px rgba(235,50,50,.3)" }, { boxShadow: "inset 0 0 0 99px rgba(235,50,50,0)" }], 380, ring(i)));
      for (const m of view.mines || []) if (m !== a.hit && !view.flags.has(m)) fade(cells[m], ring(m) + 90);
      move(cells[a.hit], [{ transform: "scale(.7)", opacity: 0.4, zIndex: 3 }, { transform: "scale(1.2)", opacity: 1, zIndex: 3 }, { transform: "none", zIndex: 3 }], 260);
    }
  }
  return { play };
})();
