"use strict";
// Cursor recording during play, and the replay player. Uses helpers from index.html at call time.

/* ---------- recording ---------- */
const Recorder = {
  buf: [], last: 0, timer: null,
  point(e, force) {
    if (!game || game.status !== "playing" || game.kind === "daily" && !running) return;
    const now = performance.now();
    if (!force && now - this.last < 40) return;
    const first = $("board").firstElementChild; if (!first) return;
    const r = first.getBoundingClientRect(); if (!r.width) return;
    this.last = now;
    const round = (v) => Math.round(v * 100) / 100;
    this.buf.push([Math.max(0, Date.now() - started), round((e.clientX - r.left) / r.width), round((e.clientY - r.top) / r.height)]);
    if (this.buf.length >= 100) this.flush();
  },
  flush() {
    if (!this.buf.length || !game) return;
    const points = this.buf.splice(0);
    send("cursor", { gameId: game.gameId, now: Math.max(0, Date.now() - started), points });
  },
  init() {
    const board = $("board");
    board.addEventListener("pointermove", (e) => this.point(e));
    // capture phase: the press position is queued and sent before the move it causes
    board.addEventListener("pointerdown", (e) => { this.point(e, true); this.flush(); }, true);
    board.addEventListener("pointerup", (e) => { this.point(e, true); this.flush(); }, true);
    this.timer = setInterval(() => { if (!document.hidden) this.flush(); }, 700);
  },
};

/* ---------- player ---------- */
let replayRaf = 0;
function stopReplay() { cancelAnimationFrame(replayRaf); replayRaf = 0; }

const clock = (ms) => `${Math.floor(ms / 60000)}:${(ms % 60000 / 1000).toFixed(2).padStart(5, "0")}`;

function replayModel(r) {
  const opened = new Set();
  const frames = (r.frames || []).map((f) => {
    const a = Array.isArray(f) ? f : [f.at, f.opened, f.flags, f.boom, f.pressed, f.action];
    for (const i of a[1] || []) opened.add(i);
    return { at: a[0] || 0, opened: new Set(opened), flags: new Set(a[2] || []), boom: new Set(a[3] || []), pressed: a[4] ?? -1, action: a[5] || "reveal" };
  });
  const recorded = Array.isArray(r.cursor) && r.cursor.length > 1;
  // older runs have no cursor track, so move between the squares that were pressed
  const cursor = recorded ? r.cursor : frames.filter((f) => f.pressed >= 0).map((f) => [f.at, f.pressed % r.w + 0.5, Math.floor(f.pressed / r.w) + 0.5]);
  const duration = Math.max(1, Math.round((r.time || 0) * 1000), frames.at(-1)?.at || 0, cursor.at(-1)?.[0] || 0);
  return { frames, cursor, recorded, duration };
}

// last index whose time is <= t, or -1
function indexAt(list, t, time) {
  let lo = 0, hi = list.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (time(list[mid]) <= t) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  return found;
}

function openReplay(source) {
  stopReplay();
  resetModalPosition("modal-replay");
  const floors = Array.isArray(source.floors) ? source.floors : [];
  let r = source;
  if (floors.length) {
    const floor = floors.find((f) => Number(f.floor) === Number(source.selectedFloor)) || floors[floors.length - 1];
    r = { ...source, ...floor, mode: `${source.mode}, floor ${floor.floor}`, result: floor.result || source.result, gameId: source.gameId, selectedFloor: floor.floor, time: floor.time, cursor: floor.cursor };
  }
  const model = replayModel(r), { frames, cursor, duration } = model;
  const modal = $("modal"), body = $("modal-body");
  $("modal-title").textContent = "Replay"; $("play").hidden = true; $("subnav").hidden = true; $("panel").hidden = false;
  const facts = [new Date(r.created).toLocaleString(), `${r.w}×${r.h}, ${r.m} mines`, r.bv != null && `3BV ${r.bv}`, r.bvs ? `${r.bvs} 3BV/s` : null, r.eff ? `${r.eff}% efficiency` : null, `${frames.length} actions`, r.assisted && "Assisted", r.fast && "Not counted: clicked too fast for a person"].filter(Boolean);
  body.innerHTML = `<div class="sunk">
    <b>${esc(r.mode)} · ${esc(r.result)} · Run #${esc(r.gameId || "local")}</b> ${r.verified ? '<span class="badge-pill" title="Timed and checked by the server">✔ Verified</span>' : ""}
    <p><small>${facts.map(esc).join(" · ")}</small></p>
    ${r.truncated ? '<div class="banner" role="status">This replay hit the recording limit, so the end may be missing.</div>' : ""}
    ${model.recorded ? "" : '<p class="hint">No cursor track was recorded for this run. The cursor moves between the squares that were pressed.</p>'}
    <div id="replay-board" class="replay-board"></div>
    <div class="replay-times"><span id="replay-now">0:00.00</span><span id="replay-progress"></span><span>${clock(duration)}</span></div>
    <input id="replay-range" type="range" min="0" max="${duration}" value="0" step="10" aria-label="Replay timeline">
    <div class="row">
      <button id="replay-start" title="Restart" aria-label="Restart"></button><button id="replay-prev" title="Previous action (←)">Back</button>
      <button id="replay-play" class="btn-go">Play</button><button id="replay-next" title="Next action (→)">Forward</button>
      <button id="replay-end" title="Go to end" aria-label="Go to end"></button>
      <label>Speed <select id="replay-speed">${[0.25, 0.5, 1, 2, 4, 8].map((s) => `<option value="${s}" ${s === 1 ? "selected" : ""}>${s}×</option>`).join("")}</select></label>
      ${floors.length > 1 ? `<label>Floor <select id="replay-floor">${floors.map((f) => `<option value="${f.floor}" ${Number(f.floor) === Number(r.selectedFloor) ? "selected" : ""}>${f.floor} · ${esc(f.room || "Floor")} · ${esc(f.result)}</option>`).join("")}</select></label>` : ""}
      <button id="replay-zini" title="Fewest clicks for this board">Best run</button><button id="replay-analyse" title="Which moves were guesses, and the odds">Analyse guesses</button><button id="replay-copy">Copy link</button><button id="replay-close" class="btn-info">Close</button>
    </div><div id="replay-report" class="rr-analysis" hidden></div></div>`;
  const el = (id) => body.querySelector("#" + id), board = el("replay-board");
  const fit = Math.floor((Math.max(260, body.clientWidth) - 30) / r.w);
  board.style.setProperty("--cell", Math.max(12, Math.min(30, fit)) + "px");
  board.style.gridTemplateColumns = `repeat(${r.w},var(--cell))`;
  board.dataset.nums = numberStyle;
  board.innerHTML = Array.from({ length: r.w * r.h }, () => '<div class="cell"></div>').join("") + '<div class="replay-cursor" aria-label="Recorded cursor" hidden></div>';
  const cells = [...board.children].slice(0, -1), pointer = board.lastElementChild;
  let now = 0, shown = -2, playing = false, speed = 1, previous = 0;

  const paintBoard = (n) => {
    const st = frames[n];
    cells.forEach((c, i) => {
      const open = st?.opened.has(i), boom = st?.boom.has(i), num = r.nums?.[i] || 0;
      let cls = "cell";
      if (st?.flags.has(i)) cls += " flag";
      if (boom) cls += " open boom"; else if (open) cls += " open" + (num ? " n" + num : "");
      if (n === frames.length - 1 && r.result === "Lost" && !open && !boom && r.mines?.includes(i) && !st?.flags.has(i)) cls += " open mine";
      if (st && i === st.pressed) cls += " replay-pressed";
      if (c.className !== cls) c.className = cls;
    });
  };
  const paint = () => {
    const n = indexAt(frames, now, (f) => f.at);
    if (n !== shown) { shown = n; paintBoard(n); el("replay-progress").textContent = frames.length ? `Action ${n + 1}/${frames.length}${n >= 0 ? " · " + ({ flag: "Right click (flag)", chord: "Chord", reveal: "Left click" }[frames[n].action] || "") : ""}` : "No moves were saved for this game."; }
    const k = indexAt(cursor, now, (p) => p[0]);
    pointer.hidden = !cursor.length;
    if (cursor.length) {
      const a = cursor[Math.max(0, k)], b = cursor[Math.min(cursor.length - 1, k + 1)];
      // glide over at most the last 400ms before the next sample, so idle time looks idle
      const from = Math.max(a[0], b[0] - 400), mix = b === a || now <= from ? 0 : Math.min(1, (now - from) / Math.max(1, b[0] - from));
      const size = cells[0].offsetWidth;
      pointer.style.transform = `translate(${cells[0].offsetLeft + (a[1] + (b[1] - a[1]) * mix) * size}px, ${cells[0].offsetTop + (a[2] + (b[2] - a[2]) * mix) * size}px)`;
    }
    const f = frames[n];
    pointer.dataset.action = f && now - f.at < 250 ? f.action : "";
    el("replay-now").textContent = clock(Math.round(now));
    el("replay-range").value = now;
  };
  const setPlaying = (on) => { playing = on; el("replay-play").innerHTML = ICONS[on ? "pause" : "play"] + (on ? "Pause" : "Play"); };
  const pause = () => { stopReplay(); setPlaying(false); };
  const seek = (t) => { now = Math.max(0, Math.min(duration, t)); paint(); };
  const step = (stamp) => {
    if (!playing || !board.isConnected) return;
    seek(now + (stamp - previous) * speed); previous = stamp;
    if (now >= duration) return pause();
    replayRaf = requestAnimationFrame(step);
  };
  const action = (dir) => {
    pause();
    const n = indexAt(frames, now, (f) => f.at);
    if (dir > 0) seek(n + 1 < frames.length ? frames[n + 1].at : duration);
    else { let m = n; while (m >= 0 && frames[m].at >= now) m--; seek(m >= 0 ? frames[m].at : 0); }
  };
  el("replay-play").onclick = () => {
    if (playing) return pause();
    if (now >= duration) seek(0);
    setPlaying(true); previous = performance.now(); replayRaf = requestAnimationFrame(step);
  };
  el("replay-start").onclick = () => { pause(); seek(0); };
  el("replay-end").onclick = () => { pause(); seek(duration); };
  el("replay-prev").onclick = () => action(-1);
  el("replay-next").onclick = () => action(1);
  el("replay-range").oninput = (e) => { pause(); seek(Number(e.target.value)); };
  el("replay-speed").onchange = (e) => { speed = Number(e.target.value) || 1; };
  if (el("replay-floor")) el("replay-floor").onchange = (e) => openReplay({ ...source, selectedFloor: Number(e.target.value) });
  el("replay-zini").hidden = !r.mines?.length || floors.length > 0;
  el("replay-zini").onclick = () => ZiniCalc.open({ w: r.w, h: r.h, mines: r.mines });
  el("replay-analyse").onclick = () => {
    const box = el("replay-report");
    box.hidden = false; box.dataset.analysis = r.gameId; box.textContent = "Checking your guesses…";
    if (floors.length) box.textContent = "Guess analysis is not available for dungeon runs.";
    else Analysis.ask(r.gameId);
  };
  el("replay-copy").onclick = async () => {
    if (!r.gameId) return toast("This replay has no public run ID.");
    const url = location.origin + "/game/" + r.gameId;
    try { await navigator.clipboard.writeText(url); toast("Replay link copied."); } catch { toast(url); }
  };
  el("replay-close").onclick = () => $("modal-close").click();
  body.tabIndex = -1;
  body.onkeydown = (e) => {
    if (e.target.matches("input,select,button")) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); action(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); action(1); }
    else if (e.code === "Space") { e.preventDefault(); e.stopPropagation(); el("replay-play").click(); }
  };
  modal.hidden = false; decorate(body); setPlaying(false); seek(0); body.focus();
}
