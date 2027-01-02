"use strict";
// Draws a game and reports what the player does to it: left, right (or long press) and chord.
class Board {
  constructor(el, on) {
    this.el = el; this.on = on; this.cells = []; this.flags = new Set(); this.focus = 0; this.flagMode = false;
    el.className = "board"; el.setAttribute("role", "grid");
    let timer = 0, held = false;
    const cell = (e) => { const c = e.target.closest(".cell"); return c ? Number(c.dataset.i) : null; };
    el.oncontextmenu = (e) => { e.preventDefault(); };
    el.onpointerdown = (e) => {
      const i = cell(e); if (i === null) return;
      held = false;
      if (e.button === 2) return this.on.flag(i);
      if (e.pointerType !== "mouse") timer = setTimeout(() => { held = true; navigator.vibrate?.(15); this.on.flag(i); }, 340);
    };
    el.onpointerup = (e) => {
      clearTimeout(timer);
      const i = cell(e); if (i === null || held || e.button !== 0) return;
      this.act(i, this.flagMode);
    };
    el.onpointercancel = el.onpointerleave = () => clearTimeout(timer);
    el.onkeydown = (e) => {
      const { w, h } = this.game, move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -w, ArrowDown: w }[e.key];
      if (move) { e.preventDefault(); this.focus = Math.max(0, Math.min(w * h - 1, this.focus + move)); this.cells[this.focus].focus(); }
      else if (e.key === " " || e.key === "Enter") { e.preventDefault(); this.act(this.focus, false); }
      else if (e.key === "f" || e.key === "F") this.on.flag(this.focus);
    };
  }
  act(i, asFlag) {
    this.focus = i;
    if (this.game.open[i]) this.on.chord(i);
    else if (asFlag) this.on.flag(i);
    else if (!this.flags.has(i)) this.on.open(i);
  }
  set(game, flags = new Set()) {
    this.game = game; this.flags = flags; this.focus = 0;
    this.el.style.setProperty("--w", game.w);
    this.el.innerHTML = Array.from({ length: game.w * game.h }, (_, i) => `<button class="cell" role="gridcell" tabindex="${i ? -1 : 0}" data-i="${i}"></button>`).join("");
    this.cells = [...this.el.children];
    this.draw();
  }
  draw(over = false) {
    const g = this.game;
    this.cells.forEach((c, i) => {
      const open = g.open[i], flag = this.flags.has(i), n = open && !g.mine[i] ? Solver.number(g, i) : 0;
      const mine = g.mine[i] && (open || over);
      c.classList.toggle("open", Boolean(open || mine));
      const glyph = mine && !flag ? 10 : flag ? 9 : n ? n - 1 : null;
      c.classList.toggle("glyph", glyph !== null);
      if (glyph !== null) c.style.setProperty("--g", glyph); else c.style.removeProperty("--g");
      c.setAttribute("aria-label", `row ${((i / g.w) | 0) + 1} column ${(i % g.w) + 1}: ${flag ? "flag" : mine ? "mine" : open ? n || "empty" : "hidden"}`);
    });
  }
  mark(list, cls, ms) {
    for (const i of list) { const c = this.cells[i]; if (!c) continue; c.classList.add(cls); if (ms) setTimeout(() => c.classList.remove(cls), ms); }
  }
  unmark(cls) { this.cells.forEach((c) => c.classList.remove(cls)); }
}
