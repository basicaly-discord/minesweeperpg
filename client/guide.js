"use strict";
// The "How to get things" page. The server writes the answers from the game's own numbers.
const Guide = {
  data: null,
  receive(m) { this.data = m.sections; loaded("guide"); if (tab === "guide") drawPanel(); },
  html() {
    if (!this.data) return loadingBlock();
    return `<h3>How to get things</h3><p>Press a question to see the answer.</p>${this.data.map((s) => `<h4>${esc(s.title)}</h4><div class="sunk guide">${s.items.map(([q, a], i) => `<details id="guide-${esc(s.title)}-${i}" data-q="${esc(q)}" ${this.open.has(q) ? "open" : ""}><summary>${esc(q)}</summary>${a.map((line) => `<p>${esc(line)}</p>`).join("")}</details>`).join("")}</div>`).join("")}`;
  },
  open: new Set(), // stays open when the page redraws
};
document.addEventListener("toggle", (e) => { const q = e.target.dataset?.q; if (q) Guide.open[e.target.open ? "add" : "delete"](q); }, true);
