"use strict";
// The ZiNi calculator window: place mines, then step through the shortest run found.
const ZiniCalc = {
  w: 9, h: 9, mines: new Set(), result: null, step: 0, timer: 0,
  build() {
    if (this.box) return;
    const box = this.box = document.createElement("div");
    box.id = "zini-box";
    box.innerHTML = `<h3>ZiNi calculator</h3><p>ZiNi is about how few clicks a board takes when you flag and chord well. Click squares to place or remove mines, then press Calculate to see the numbers and step through the best run.</p>
      <div class="row">Width <input type="number" data-z="w" min="2" max="50"> Height <input type="number" data-z="h" min="2" max="40"> Mines <input type="number" data-z="count" min="0">
        <button type="button" data-z="random">Random board</button><button type="button" data-z="clear">Empty board</button></div>
      <div class="row"><button type="button" class="btn-go" data-z="solve">Calculate</button><span data-z="out" role="status"></span></div>
      <div class="row" data-z="steps" hidden><button type="button" data-z="first">Start</button><button type="button" data-z="back">Back</button><button type="button" data-z="next">Next</button><button type="button" data-z="play">Play</button><span data-z="where"></span></div>
      <div class="scroll"><div class="mini-board" data-z="grid"></div></div>`;
    box.addEventListener("click", (e) => this.click(e));
    this.scatter(9, 9, 10);
    this.sync();
  },
  // the page under Play > ZiNi calculator
  mount(panel) {
    this.build();
    if (this.dialog?.open) return;
    if (this.box.parentElement !== panel) panel.replaceChildren(this.box);
  },
  // a window over a replay, with that board filled in
  open(board) {
    this.build();
    if (!this.dialog) {
      this.dialog = document.createElement("dialog");
      this.dialog.className = "zini-dialog";
      this.dialog.innerHTML = '<div class="row" style="justify-content:flex-end"><button type="button">Close</button></div>';
      this.dialog.querySelector("button").onclick = () => this.dialog.close();
      this.dialog.addEventListener("close", () => { this.stop(); this.box.remove(); if (tab === "zini") drawPanel(); });
      document.body.appendChild(this.dialog);
    }
    this.w = board.w; this.h = board.h; this.mines = new Set(board.mines);
    this.dialog.appendChild(this.box);
    if (!this.dialog.open) this.dialog.showModal();
    this.sync();
    this.solve();
  },
  el(name) { return this.box.querySelector(`[data-z="${name}"]`); },
  scatter(w, h, m) {
    this.w = w; this.h = h;
    const cells = [...Array(w * h).keys()];
    this.mines = new Set();
    while (this.mines.size < Math.min(m, w * h - 1)) this.mines.add(cells.splice(Math.floor(Math.random() * cells.length), 1)[0]);
  },
  sync() {
    this.el("w").value = this.w; this.el("h").value = this.h; this.el("count").value = this.mines.size;
    this.reset();
  },
  reset() { this.stop(); this.result = null; this.el("out").textContent = ""; this.el("steps").hidden = true; this.draw(); },
  size() {
    const clamp = (v, min, max, d) => Math.min(max, Math.max(min, Math.floor(v) || d));
    return [clamp(this.el("w").value, 2, 50, 9), clamp(this.el("h").value, 2, 40, 9)];
  },
  click(e) {
    const cell = e.target.closest("[data-zc]"), action = e.target.closest("button[data-z]")?.dataset.z;
    if (cell) { const i = Number(cell.dataset.zc); this.mines.has(i) ? this.mines.delete(i) : this.mines.add(i); this.el("count").value = this.mines.size; return this.reset(); }
    if (action === "random") { const [w, h] = this.size(); this.scatter(w, h, Math.max(0, Math.floor(this.el("count").value) || 0)); this.sync(); }
    else if (action === "clear") { [this.w, this.h] = this.size(); this.mines = new Set(); this.sync(); }
    else if (action === "solve") { const [w, h] = this.size(); if (w !== this.w || h !== this.h) this.scatter(w, h, Math.floor(this.el("count").value) || 0); this.sync(); this.solve(); }
    else if (action === "first") this.go(0);
    else if (action === "back") this.go(this.step - 1);
    else if (action === "next") this.go(this.step + 1);
    else if (action === "play") this.play();
  },
  solve() {
    this.el("out").textContent = "Calculating…";
    setTimeout(() => {
      this.result = ZiNi.solve(this.w, this.h, this.mines, 900);
      const r = this.result, n = r.best.length;
      this.el("out").innerHTML = `3BV <b>${r.bv}</b> · ZiNi <b>${r.zini}</b> · Shortest run found <b>${n} clicks</b>${n ? ` · ${Math.round((r.bv / n) * 100)}% efficiency` : ""}`;
      this.el("steps").hidden = false;
      this.go(0);
    }, 30);
  },
  go(step) {
    const n = this.result.best.length;
    this.step = Math.max(0, Math.min(n, step));
    const move = this.result.best[this.step - 1];
    this.el("where").textContent = move ? `Click ${this.step} of ${n}: ${{ open: "open", flag: "flag", chord: "chord" }[move[0]]} row ${Math.floor(move[1] / this.w) + 1}, col ${(move[1] % this.w) + 1}` : `Press Next or Play to see all ${n} clicks.`;
    this.draw();
  },
  play() {
    if (this.timer) return this.stop();
    if (this.step >= this.result.best.length) this.go(0);
    this.el("play").textContent = "Pause";
    this.timer = setInterval(() => { this.go(this.step + 1); if (this.step >= this.result.best.length) this.stop(); }, 250);
  },
  stop() { clearInterval(this.timer); this.timer = 0; if (this.box) this.el("play").textContent = "Play"; },
  draw() {
    const b = ZiNi.read(this.w, this.h, this.mines), open = new Set(), flags = new Set();
    const moves = this.result ? this.result.best.slice(0, this.step) : [];
    const reveal = (i) => { if (open.has(i) || b.mine[i]) return; open.add(i); if (!b.num[i]) b.near[i].forEach(reveal); };
    for (const [type, i] of moves) type === "flag" ? flags.add(i) : type === "open" ? reveal(i) : b.near[i].forEach(reveal);
    const now = moves.at(-1)?.[1];
    let html = "";
    for (let i = 0; i < b.size; i++) {
      let cls = "cell", text = "";
      if (open.has(i)) { cls += " open" + (b.num[i] ? " n" + b.num[i] : ""); text = b.num[i] || ""; }
      else if (flags.has(i)) { cls += " flag"; text = ""; }
      else if (b.mine[i]) { cls += " zmine"; text = ""; }
      if (i === now) cls += " znow";
      html += this.result ? `<div class="${cls}">${text}</div>` : `<button type="button" class="${cls}" data-zc="${i}" aria-label="Row ${Math.floor(i / this.w) + 1}, column ${(i % this.w) + 1}${b.mine[i] ? ": mine" : ""}">${text}</button>`;
    }
    const grid = this.el("grid");
    grid.style.gridTemplateColumns = `repeat(${this.w}, var(--cell))`;
    grid.innerHTML = html;
  },
};
