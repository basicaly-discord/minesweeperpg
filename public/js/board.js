"use strict";
// Drawing a board. A view is { w, h, cells: [number | null], flags: Set, mines: [] | null, hit }.
const Board = {
  // wait: squares clicked but not answered yet; they stay pressed in
  view(w, h) { return { w, h, cells: Array(w * h).fill(null), flags: new Set(), wait: new Set(), mines: null, hit: -1 }; },
  build(el, view) {
    el.classList.add("board"); el.style.setProperty("--w", view.w);
    el.innerHTML = '<div class="cell"></div>'.repeat(view.w * view.h);
    el.shown = []; el.down = [];
    this.draw(el, view);
  },
  // only squares that changed are touched, so a large board stays quick
  draw(el, view) {
    const mines = view.mines && new Set(view.mines), cells = el.children;
    for (let i = 0; i < cells.length; i++) {
      const n = view.cells[i], flag = view.flags.has(i), mine = mines?.has(i);
      const glyph = flag ? 9 : mine ? 10 : n ? n - 1 : null;
      const cls = `cell${n !== null || (mine && !flag) ? " open" : view.wait.has(i) ? " wait" : ""}${glyph === null ? "" : " g"}${i === view.hit ? " boom" : ""}${mines && flag && !mine ? " wrong" : ""}`;
      if (el.shown[i] === cls + glyph) continue;
      el.shown[i] = cls + glyph; cells[i].className = cls;
      if (glyph !== null) cells[i].style.setProperty("--g", glyph);
    }
  },
  // applies one action as the server reported it
  apply(view, a) {
    if (a.a === "f") a.on ? view.flags.add(a.i) : view.flags.delete(a.i);
    for (const [i, n] of a.c || []) { view.cells[i] = n; view.flags.delete(i); }
    if (a.hit !== undefined) view.hit = a.hit;
  },
  around(w, h, i) {
    const x = i % w, y = (i / w) | 0, out = [];
    for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) if (a !== x || b !== y) out.push(b * w + a);
    return out;
  },
  // pushes in the square under a held button; on an open number, the covered squares around it
  press(el, view, i) {
    const near = i === null || i < 0 ? [] : view.cells[i] ? this.around(view.w, view.h, i) : [i];
    const down = near.filter((j) => view.cells[j] === null && !view.flags.has(j));
    if (down.length === el.down.length && down.every((j, k) => j === el.down[k])) return;
    el.down.forEach((j) => el.children[j]?.classList.remove("down"));
    down.forEach((j) => el.children[j].classList.add("down"));
    // redrawing a square clears its classes, so let the next draw look at these again
    el.down = down;
  },
  // squares as large as fit, the same on every level where there is room
  size(w, room) { return Math.max(16, Math.min(32, Math.floor((room - 16) / (w + 1.5)))); },
};
