"use strict";
// The "Run history" page: personal records, filters, search by run ID and side-by-side comparison.
const History = {
  data: null, mode: "all", result: "all", sort: "new", find: "", page: 0, compare: [],
  names: { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert", ng_beginner: "No Guess Beginner", ng_intermediate: "No Guess Intermediate", ng_expert: "No Guess Expert", daily: "Daily", puzzle: "Puzzle", event: "Weekly event", custom: "Custom", dungeon: "Dungeon", duel: "Duel" },
  secs: (v) => (v == null ? "—" : Number(v).toFixed(2) + "s"),
  rows() {
    const q = this.find.replace("#", "").trim();
    const list = this.data.rows.filter((r) => (this.mode === "all" || r.mode === this.mode) && (this.result === "all" || r.result === this.result) && (!q || String(r.gameId).includes(q)));
    if (this.sort === "old") list.reverse();
    if (this.sort === "fast") list.sort((a, b) => (b.result === "Won") - (a.result === "Won") || a.time - b.time);
    if (this.sort === "bvs") list.sort((a, b) => (b.bvs || 0) - (a.bvs || 0));
    return list;
  },
  html() {
    if (!this.data) return '<div class="sunk" role="status">Loading your runs…</div>';
    const opts = (cur, list) => list.map(([v, t]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`).join("");
    const cards = Object.entries(this.data.summary).filter(([, s]) => s.played).map(([mode, s]) => `<div class="card"><b>${this.names[mode]}</b><br>
      <small title="Wins out of all finished or abandoned runs">${s.wins} wins / ${s.played} runs (${Math.round(s.wins / s.played * 100)}%)</small><br>
      Best <b>${this.secs(s.best)}</b><br>Average <b>${this.secs(s.average)}</b><br>Last 5 wins <b>${this.secs(s.avg5)}</b><br>
      <span title="Standard deviation of your last 12 winning times. Lower means steadier.">Consistency ±${this.secs(s.spread)}</span><br>
      Best 3BV/s <b>${s.bestBvs ?? "—"}</b> · Efficiency <b>${s.bestEff == null ? "—" : s.bestEff + "%"}</b></div>`).join("");
    const list = this.rows(), pages = Math.max(1, Math.ceil(list.length / 25));
    this.page = Math.min(this.page, pages - 1);
    const body = list.slice(this.page * 25, this.page * 25 + 25).map((r) => `<tr>
      <td><input type="checkbox" data-compare="${r.gameId}" aria-label="Compare run ${r.gameId}" ${this.compare.includes(r.gameId) ? "checked" : ""}></td>
      <td>#${r.gameId}</td><td>${this.names[r.mode] || esc(r.mode)}</td><td>${esc(r.result)}${r.verified ? " ✔" : ""}${r.assisted ? " · Assisted" : ""}</td>
      <td>${this.secs(r.time)}</td><td>${r.bvs || "—"}</td><td>${r.eff ? r.eff + "%" : "—"}</td><td>${new Date(r.created).toLocaleDateString()}</td>
      <td><button data-game="${r.gameId}" class="btn-info">Watch</button> <button data-share="${r.gameId}">Share</button></td></tr>`).join("");
    const picked = this.compare.map((id) => this.data.rows.find((r) => r.gameId === id)).filter(Boolean);
    const fields = [["Mode", (r) => this.names[r.mode]], ["Result", (r) => r.result], ["Time", (r) => this.secs(r.time)], ["3BV", (r) => r.bv], ["3BV/s", (r) => r.bvs], ["Efficiency", (r) => r.eff && r.eff + "%"], ["Left clicks", (r) => r.leftClicks], ["Right clicks", (r) => r.rightClicks], ["Chords", (r) => r.chords]];
    const compare = picked.length === 2 ? `<div class="sunk"><b>Comparison</b>${table(["", ...picked.map((r) => "#" + r.gameId)], fields.map(([name, f]) => `<tr><td>${name}</td>${picked.map((r) => `<td>${esc(f(r) ?? "—")}</td>`).join("")}</tr>`).join(""))}</div>` : "";
    return `<h3>Run history</h3>
      ${cards ? `<div class="cards">${cards}</div>` : ""}
      <div class="row">
        <label>Mode <select id="h-mode">${opts(this.mode, [["all", "All"], ...Object.entries(this.names)])}</select></label>
        <label>Result <select id="h-result">${opts(this.result, [["all", "All"], ["Won", "Won"], ["Lost", "Lost"], ["Abandoned", "Abandoned"]])}</select></label>
        <label>Sort <select id="h-sort">${opts(this.sort, [["new", "Newest"], ["old", "Oldest"], ["fast", "Fastest wins"], ["bvs", "Highest 3BV/s"]])}</select></label>
        <input id="h-find" value="${esc(this.find)}" placeholder="Run ID" inputmode="numeric" size="9" aria-label="Search by run ID">
        <button id="h-open">Open ID</button>
        <button id="h-export" title="Download all your runs as a JSON file (works with BVForge Tracker for Mac)">Export JSON</button>
      </div>
      ${this.glossary()}
      <p class="hint">Tick two runs to compare them. ✔ means the server verified the win.</p>${compare}
      ${list.length ? table(["", "Run", "Mode", "Result", "Time", "3BV/s", "Eff.", "Date", ""], body) : '<div class="sunk">No runs match. Finish a game and it will show up here.</div>'}
      <div class="row" style="margin-top:8px"><button id="h-prev" ${this.page ? "" : "disabled"}>Newer page</button><span>Page ${this.page + 1} of ${pages} · ${list.length} runs</span><button id="h-next" ${this.page < pages - 1 ? "" : "disabled"}>Next page</button></div>`;
  },
  init() {
    document.addEventListener("change", (e) => {
      const key = { "h-mode": "mode", "h-result": "result", "h-sort": "sort" }[e.target.id];
      if (key) { this[key] = e.target.value; this.page = 0; drawPanel(); }
      if (e.target.dataset.compare) {
        const id = Number(e.target.dataset.compare);
        this.compare = e.target.checked ? [...this.compare, id].slice(-2) : this.compare.filter((x) => x !== id);
        drawPanel();
      }
    });
    document.addEventListener("input", (e) => { if (e.target.id === "h-find") { this.find = e.target.value; this.page = 0; drawPanel(); } });
    document.addEventListener("click", async (e) => {
      const id = e.target.closest("button")?.id;
      if (id === "h-prev" || id === "h-next") { this.page += id === "h-next" ? 1 : -1; drawPanel(); }
      if (id === "h-open") { const run = this.find.replace("#", "").trim(); /^\d+$/.test(run) ? send("game_get", { id: run }) : toast("Type a run number first."); }
      if (id === "h-export") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "bvforge", version: 1, runs: this.data.rows })], { type: "application/json" }));
        a.download = "bvforge-runs.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
      const share = e.target.closest("[data-share]");
      if (share) { const url = location.origin + "/game/" + share.dataset.share; try { await navigator.clipboard.writeText(url); toast("Run link copied."); } catch { toast(url); } }
    });
  },
};

// Shown on a player's profile: how they have done per difficulty, and where they stand.
History.profileBlock = function (p) {
  if (!p.runs) return "";
  const rows = Object.entries(p.runs).filter(([, s]) => s.played);
  const place = (m) => (p.place?.[m] ? ` <span class="badge-pill" title="Position on the all-time best-time board">#${p.place[m].place} of ${p.place[m].of}</span>` : "");
  if (!rows.length) return `<div class="sunk" style="margin-top:8px"><b>Performance by difficulty</b><br><small>No finished runs recorded yet. Runs have been recorded since version 2.3.0.</small></div>`;
  return `<div class="sunk" style="margin-top:8px"><b>Performance by difficulty</b>${table(
    ["Board", "Runs", "Wins", "Win rate", "Best", "Average", "Last 5", "Consistency", "Best 3BV/s", "Best eff."],
    rows.map(([mode, s]) => `<tr><td>${this.names[mode] || esc(mode)}${place(mode)}</td><td>${s.played}</td><td>${s.wins}</td>
      <td>${Math.round(s.wins / s.played * 100)}%</td><td>${this.secs(s.best)}</td><td>${this.secs(s.average)}</td>
      <td>${this.secs(s.avg5)}</td><td>±${this.secs(s.spread)}</td><td>${s.bestBvs ?? "—"}</td><td>${s.bestEff == null ? "—" : s.bestEff + "%"}</td></tr>`).join(""))}
    ${this.glossary()}</div>`;
};

// Plain explanations of the numbers used across the site.
History.glossary = function () {
  const terms = [
    ["3BV", "The fewest left clicks that can clear a board, if you never waste one. It measures how much work the board is."],
    ["3BV/s", "3BV divided by your time. Higher means you cleared more board per second."],
    ["Efficiency", "3BV divided by the clicks you actually used, as a percentage. Good flagging and chording can push it above 100%."],
    ["ZiNi", "About how few clicks the board takes when flags and chords are used well. Always at or below 3BV."],
    ["Consistency", "How far your winning times spread around your average. A smaller number means steadier play."],
    ["Last 5", "The average of your five most recent wins on that board."],
    ["Verified", "The server timed the run and found it possible for a human. Only verified runs reach the record boards."],
    ["Assisted", "The run used a hint or another helper, so it is kept out of the record boards."],
  ];
  return `<details class="sunk"><summary>What these numbers mean</summary><dl class="glossary">${terms.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join("")}</dl></details>`;
};
