"use strict";
// Quiet board animations, for play and replays. Only for show: the squares have already changed.
// Only colour and opacity move, so nothing jumps and a large board stays smooth.
const Fx = (() => {
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  const move = (el, frames, ms, delay = 0, pseudoElement) => el?.animate(frames, { duration: ms, delay, easing: "ease-out", fill: "backwards", pseudoElement });
  const distance = (i, j, w) => Math.hypot((i % w) - (j % w), ((i / w) | 0) - ((j / w) | 0));
  const fadeIn = (el, ms, delay) => move(el, [{ opacity: 0 }, { opacity: 1 }], ms, delay, "::after");

  // grid: the board; a: one action as the server reported it; state: "won", "lost" or "playing"
  function play(grid, view, a, state) {
    if (still.matches) return;
    const cells = grid.children, w = view.w, css = getComputedStyle(grid), color = (name) => css.getPropertyValue(name).trim();
    const fresh = color("--fresh"), open = color("--open"), face = color("--face");
    if (a.a === "f") { if (a.on) fadeIn(cells[a.i], 90); return; }
    // new squares start light and settle, one short wave from the click
    for (const [i] of a.c || []) {
      const wait = Math.min(180, distance(i, a.i, w) * 14);
      move(cells[i], [{ backgroundColor: fresh }, { backgroundColor: open }], 200, wait);
      if (view.cells[i]) fadeIn(cells[i], 120, wait);
    }
    if (state === "lost") {
      const edge = cells[0].offsetWidth / 8 + "px", lit = color("--lit"), shade = color("--shade");
      const covered = { backgroundColor: face, borderWidth: edge, borderColor: `${lit} ${shade} ${shade} ${lit}` }; // stays a closed square until its turn
      // the square turns red, then the other mines come up, nearest first
      move(cells[a.hit], [{ backgroundColor: open }, { backgroundColor: "#e22" }], 140);
      const rest = (view.mines || []).filter((m) => m !== a.hit && !view.flags.has(m)).sort((p, q) => distance(p, a.hit, w) - distance(q, a.hit, w));
      rest.forEach((m, k) => { const wait = 120 + (k / rest.length) * 420; move(cells[m], [covered, { backgroundColor: open }], 160, wait); fadeIn(cells[m], 160, wait); });
    }
    if (state === "won") {
      // one soft light passes over the board from the last click
      for (let i = 0; i < cells.length; i++) { const base = view.cells[i] === null ? face : open; move(cells[i], [{ backgroundColor: base }, { backgroundColor: fresh }, { backgroundColor: base }], 420, distance(i, a.i, w) * 26); }
      for (const m of view.mines || []) if (!a.flagged?.has(m)) fadeIn(cells[m], 200, distance(m, a.i, w) * 26);
    }
  }
  return { play };
})();
