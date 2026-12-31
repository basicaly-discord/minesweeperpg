"use strict";
// The weekly event page.
const Compete = {
  data: null,
  load() { send("compete"); },
  receive(m) { this.data = m; if (tab === "compete") drawPanel(); },
  score: (v, unit) => (unit === "clicks" ? `${v} clicks` : `${Number(v).toFixed(2)}s`),
  left(ms) { const h = Math.max(0, Math.floor(ms / 3600000)); return h >= 48 ? `${Math.floor(h / 24)} days` : h >= 1 ? `${h} hours` : "under an hour"; },
  play(n) {
    if (!abandonOk()) return;
    const again = this.data.boards[n].result?.status === "playing";
    if (!again && !confirm("You get one try at this board and the timer starts right away. Start?")) return;
    openTab("play"); setIntroDone(); drawn = ""; resetRunResults(); send("event_play", { n });
  },
  html() {
    const d = this.data; if (!d) return loadingBlock();
    const cleared = d.boards.filter((b) => b.result?.status === "Won").length, playing = (b) => b.result?.status === "playing";
    const live = (b) => playing(b) && game?.kind === "event" && game.event?.n === b.n && game.status === "playing";
    return `<div class="event-head"><small>Weekly event</small><h2>${esc(d.name)}</h2><p>${esc(d.rule)} Everyone plays the same boards, once each. They can all be solved without guessing.</p>
        <b>Ends in ${this.left(d.ends - Date.now())}</b> <span>(Monday 00:00 UTC). Next week: ${esc(d.next)}.</span></div>
      <h3>Your boards</h3><div class="event-boards">${d.boards.map((b) => `<div class="card event-board ${b.result?.status === "Won" ? "done" : ""}"><b>Board ${b.n + 1}</b><small>${esc(b.mode)}</small>
        ${!b.result ? `<button type="button" class="btn-go" data-event="${b.n}">Play</button>` : live(b) ? `<button type="button" data-event="${b.n}">Resume</button>` : playing(b) ? "<span>No finish</span>"
        : b.result.status === "Won" ? `<span>${this.score(d.unit === "clicks" ? b.result.clicks : b.result.time, d.unit)}</span>` : "<span>Mine hit or given up</span>"}
        ${b.result?.gameId ? `<button type="button" data-game="${b.result.gameId}">Watch</button>` : ""}</div>`).join("")}</div>
      <p>${d.me ? `You are <b>${d.me.place} of ${d.entrants}</b> with ${cleared} cleared.` : "Clear one board to get on the table."} More boards cleared always ranks higher.</p>
      <h3>Standings</h3>${d.rows.length ? table(["Place", "Player", "Cleared", d.unit === "clicks" ? "Total clicks" : "Total time"], d.rows.map((r) => `<tr class="${r.id === me.id ? "me-row" : ""}"><td>${r.place}</td><td>${playerBadge(r, true)}</td><td>${r.cleared} of ${d.boards.length}</td><td>${this.score(r.score, d.unit)}</td></tr>`).join("")) : '<div class="sunk">Nobody has cleared a board yet this week.</div>'}
      <div class="event-foot"><div class="sunk"><b>Prizes</b><br>1st: ${d.prizes[0].gold} gold, ${d.prizes[0].gems} gems<br>2nd: ${d.prizes[1].gold} gold, ${d.prizes[1].gems} gems<br>3rd: ${d.prizes[2].gold} gold, ${d.prizes[2].gems} gem<br>Everyone else who clears a board: ${d.prizes[3].gold} gold</div>
        <div class="sunk"><b>Last week</b><br>${d.podium.length ? d.podium.map((p) => `${p.place}. ${playerBadge(p, true)} ${p.cleared} cleared, ${this.score(p.score, d.lastUnit)}`).join("<br>") : "No results yet."}</div>
        <div class="sunk"><b>Your medals</b><br>${d.medals[0]} first, ${d.medals[1]} second, ${d.medals[2]} third</div></div>`;
  },
};
document.addEventListener("click", (e) => { const n = e.target.closest("[data-event]")?.dataset.event; if (n !== undefined) Compete.play(Number(n)); });
