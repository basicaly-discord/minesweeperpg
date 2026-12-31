"use strict";
// Shows the guess report for a run, in the replay window and under a finished board.
const Analysis = {
  cache: new Map(),
  ask(gameId) {
    if (!gameId) return;
    if (this.cache.has(gameId)) return this.fill(gameId);
    send("analyze", { id: gameId });
  },
  receive(m) { this.cache.set(m.gameId, m); this.fill(m.gameId); },
  pct: (p) => (p > 0 && p < 0.001 ? "under 0.1%" : p < 1 && p > 0.999 ? "over 99.9%" : Math.round(p * 1000) / 10 + "%"),
  html(a) {
    if (a.error) return `<small>${esc(a.error)}</small>`;
    const partial = a.skipped ? `<p class="hint">${a.skipped} move(s) were too tangled to calculate and are left out.</p>` : "";
    if (!a.guesses.length) return `<b>No guesses.</b> <span>Every square you opened after the first click could be proved safe.</span>${partial}`;
    const rows = a.guesses.map((g) => {
      const why = g.risk > 1 - 1e-9 ? "it was certainly a mine" : g.forced ? `forced, the best square was ${this.pct(g.best)}` : "a safe square existed";
      return `<li><b>Move ${g.move}</b>, row ${g.y} col ${g.x}${g.chord ? " (chord)" : ""}: ${this.pct(g.risk)} mine risk, ${why}. <b>${g.survived ? "Survived" : "Hit"}.</b></li>`;
    }).join("");
    return `<b>${a.guesses.length} guess${a.guesses.length === 1 ? "" : "es"}. Chance of surviving ${a.guesses.length === 1 ? "it" : "all of them"}: ${this.pct(a.winChance)}</b>
      <ul class="rr-guesses">${rows}</ul>${partial}`;
  },
  fill(gameId) {
    const a = this.cache.get(gameId);
    document.querySelectorAll(`[data-analysis="${Number(gameId)}"]`).forEach((el) => (el.innerHTML = this.html(a)));
  },
};
