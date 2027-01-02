"use strict";
// Drawing a board. A view is { w, h, cells: [number | null], flags: Set, mines: [] | null, hit }.
const Board = {
  view(w, h) { return { w, h, cells: Array(w * h).fill(null), flags: new Set(), mines: null, hit: -1 }; },
  build(el, view) {
    el.classList.add("board"); el.style.setProperty("--w", view.w);
    el.innerHTML = '<div class="cell"></div>'.repeat(view.w * view.h);
    this.draw(el, view);
  },
  draw(el, view) {
    const mines = view.mines && new Set(view.mines);
    [...el.children].forEach((c, i) => {
      const n = view.cells[i], flag = view.flags.has(i), mine = mines?.has(i);
      const glyph = flag ? 9 : mine ? 10 : n ? n - 1 : null;
      const cls = `cell${n !== null || (mine && !flag) ? " open" : ""}${glyph === null ? "" : " g"}${i === view.hit ? " boom" : ""}${mines && flag && !mine ? " wrong" : ""}`;
      if (c.className !== cls) c.className = cls;
      if (glyph !== null) c.style.setProperty("--g", glyph);
    });
  },
  // applies one action as the server reported it
  apply(view, a) {
    if (a.a === "f") a.on ? view.flags.add(a.i) : view.flags.delete(a.i);
    for (const [i, n] of a.c || []) view.cells[i] = n;
    if (a.hit !== undefined) view.hit = a.hit;
  },
  // shows one covered square pushed in, or none
  press(el, i) {
    el.querySelector(".down")?.classList.remove("down");
    if (i !== null && i >= 0) el.children[i]?.classList.add("down");
  },
  // squares as large as fit, the same on every level where there is room
  size(w, room) { return Math.max(16, Math.min(32, Math.floor((room - 16) / (w + 1.5)))); },
};
