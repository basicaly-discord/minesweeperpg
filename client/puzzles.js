"use strict";
// The Puzzles list and the puzzle maker.
const PuzzleTab = {
  list: null, tier: "all", show: "all", waiting: false,
  tiers: { Patterns: "Compare two numbers that share squares, like 1-2-1 and 1-1.", Advanced: "Follow a chain of several numbers at once.", "Mine counting": "The last squares only work out if you count the mines that are left." },
  load() { send("puzzle_list"); },
  receive(list) { this.list = list; if (tab === "puzzles") drawPanel(); },
  rows() { return (this.list || []).filter((p) => (this.tier === "all" || p.tier === this.tier) && (this.show === "all" || (this.show === "new" ? !p.solved : p.mine))).sort((a, b) => (a.by === "BVForge") - (b.by === "BVForge") || b.created - a.created || a.score - b.score); },
  play(id) { if (!abandonOk()) return; openTab("play"); setIntroDone(); drawn = ""; resetRunResults(); send("puzzle_play", { id }); },
  next(id) {
    const open = (this.list || []).filter((p) => !p.solved && p.id !== id && !p.mine);
    open.length ? this.play(open[0].id) : (toast("That was the last unsolved puzzle."), openTab("puzzles"));
  },
  html() {
    if (!this.list) return loadingBlock();
    const opts = (cur, list) => list.map(([v, t]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`).join("");
    const rows = this.rows(), done = this.list.filter((p) => p.solved).length;
    return `<h3>Puzzles</h3><p>Finish the board from the position shown. Every puzzle has been checked: it never needs a guess, but counting around one number at a time will not be enough. Hit a mine and you start over.</p>
      <div class="row"><label>Type <select id="pz-tier">${opts(this.tier, [["all", "All"], ...Object.keys(this.tiers).map((t) => [t, t])])}</select></label>
        <label>Show <select id="pz-show">${opts(this.show, [["all", "All"], ["new", "Not solved yet"], ["mine", "Made by me"]])}</select></label>
        <span>${done} of ${this.list.length} solved</span><button type="button" data-tab="pzedit" class="btn-go">Make a puzzle</button></div>
      ${this.tier !== "all" ? `<p class="hint">${this.tiers[this.tier]}</p>` : ""}
      ${rows.length ? table(["Puzzle", "By", "Board", "Type", "Solved by", "Fastest", "You", ""], rows.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.by)}</td><td>${p.w}x${p.h}, ${p.m} mines</td><td>${esc(p.tier)}</td>
        <td>${p.by === "BVForge" ? "—" : p.solves}</td><td>${p.best && p.by !== "BVForge" ? `${p.best.time.toFixed(2)}s by ${esc(p.best.name)}` : "—"}</td><td>${p.solved ? p.solved.toFixed(2) + "s" : "—"}</td>
        <td><button type="button" data-pz-play="${p.id}" class="btn-go">${p.solved ? "Replay" : "Solve"}</button>${p.by !== "BVForge" && (p.mine || can("puzzles")) ? ` <button type="button" data-pz-del="${p.id}" class="btn-danger">Delete</button>` : ""}</td></tr>`).join("")) : '<div class="sunk">No puzzles here yet.</div>'}`;
  },
};

const PuzzleMaker = {
  w: 8, h: 8, mines: new Set(), start: new Set(), tool: "mine", report: null, name: "",
  html() {
    const b = ZiNi.read(this.w, this.h, this.mines), open = new Set();
    const reveal = (i) => { const stack = [i]; while (stack.length) { const c = stack.pop(); if (open.has(c) || b.mine[c]) continue; open.add(c); if (!b.num[c]) stack.push(...b.near[c]); } };
    [...this.start].forEach(reveal);
    const stuck = new Set(this.report?.stuck || []);
    const cells = Array.from({ length: b.size }, (_, i) => {
      const shown = open.has(i), cls = b.mine[i] ? " zmine" : shown ? " open" + (b.num[i] ? " n" + b.num[i] : "") : stuck.has(i) ? " open pz-reach" + (b.num[i] ? " n" + b.num[i] : "") : "";
      return `<button type="button" class="cell${cls}${this.start.has(i) ? " pz-start" : ""}" data-pz-cell="${i}" aria-label="Row ${Math.floor(i / this.w) + 1}, column ${i % this.w + 1}${b.mine[i] ? ": mine" : this.start.has(i) ? ": starting square" : ""}"></button>`;
    }).join("");
    const r = this.report, tools = [["mine", "Place mines"], ["start", "Mark starting squares"]];
    return `<h3>Make a puzzle</h3>
      <p>Place the mines, then mark the squares players can see at the start. The numbers fill themselves in, so the position is always a real one. Before it can be published it is solved by the server: it must never need a guess, and must need at least one real pattern.</p>
      <div class="row">Width <input type="number" id="pz-w" min="4" max="16" value="${this.w}"> Height <input type="number" id="pz-h" min="4" max="16" value="${this.h}"> <button type="button" data-pz="size">Resize</button><button type="button" data-pz="random">Random mines</button><button type="button" data-pz="clear">Clear</button></div>
      <div class="row" role="group" aria-label="Tool">${tools.map(([k, t]) => `<button type="button" data-pz-tool="${k}" aria-pressed="${this.tool === k}" class="${this.tool === k ? "on" : ""}">${t}</button>`).join("")}<span>${this.mines.size} mines, ${open.size} squares shown</span></div>
      <div class="scroll"><div class="mini-board" style="grid-template-columns:repeat(${this.w},var(--cell))">${cells}</div></div>
      <div class="row" style="margin-top:8px"><button type="button" data-pz="check">Check it</button><input id="pz-name" maxlength="40" placeholder="Puzzle name" value="${esc(this.name)}"><button type="button" data-pz="publish" class="btn-go">Publish</button></div>
      <div id="pz-report" role="status">${!r ? "" : r.published ? `<div class="sunk"><b>Published.</b> Type: ${esc(r.tier)}. <button type="button" data-tab="puzzles">See all puzzles</button></div>`
        : r.error ? `<div class="sunk"><b>Not ready.</b> ${esc(r.error)}</div>`
        : `<div class="sunk"><b>Good puzzle.</b> No guessing needed. Type: ${esc(r.tier)}. It takes ${r.steps[1]} pattern step(s), ${r.steps[2]} chain step(s) and ${r.steps[3]} mine-counting step(s).</div>`}</div>`;
  },
  change() { this.report = null; drawPanel(); },
  cell(i) {
    if (this.tool === "mine") { this.start.delete(i); this.mines.has(i) ? this.mines.delete(i) : this.mines.add(i); }
    else { if (this.mines.has(i)) return toast("A mine cannot be a starting square."); this.start.has(i) ? this.start.delete(i) : this.start.add(i); }
    this.change();
  },
  act(a) {
    if (a === "check" || a === "publish") return send("puzzle_check", { w: this.w, h: this.h, mines: [...this.mines], start: [...this.start], name: this.name, publish: a === "publish" });
    if (a === "size") { const side = (id) => Math.min(16, Math.max(4, Math.floor($(id).value) || 8)); this.w = side("pz-w"); this.h = side("pz-h"); }
    this.mines = new Set(); this.start = new Set();
    if (a === "random") while (this.mines.size < Math.round(this.w * this.h * 0.2)) this.mines.add(Math.floor(Math.random() * this.w * this.h));
    this.change();
  },
};
document.addEventListener("input", (e) => { if (e.target.id === "pz-name") PuzzleMaker.name = e.target.value; });
document.addEventListener("change", (e) => {
  if (e.target.id === "pz-tier") { PuzzleTab.tier = e.target.value; drawPanel(); }
  if (e.target.id === "pz-show") { PuzzleTab.show = e.target.value; drawPanel(); }
});
document.addEventListener("click", (e) => {
  const d = e.target.closest("button")?.dataset; if (!d) return;
  if (d.pzPlay) PuzzleTab.play(d.pzPlay);
  else if (d.pzNext) PuzzleTab.next(d.pzNext);
  else if (d.pzDel) { if (confirm("Delete this puzzle for everyone?")) send("puzzle_delete", { id: d.pzDel }); }
  else if (d.pzCell) PuzzleMaker.cell(Number(d.pzCell));
  else if (d.pzTool) { PuzzleMaker.tool = d.pzTool; drawPanel(); }
  else if (d.pz) PuzzleMaker.act(d.pz);
});
