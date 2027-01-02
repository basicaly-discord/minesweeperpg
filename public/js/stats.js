"use strict";
// Everything worth knowing about the board just played. A round: { w, h, mines, actions, path, ms, won }.
const Stats = (() => {
  // what each term means
  const TIPS = {
    "Time": "First click to last click.",
    "3BV": "Fewest left clicks needed to clear the board without flags.",
    "3BV/s": "3BV solved per second.",
    "Estimated time": "Full board time at the same 3BV/s.",
    "Difficulty": "Based on mine count and density. Beginner is 38, Expert is 1,053. Wins on very low 3BV boards score lower.",
    "Cleared": "Safe squares opened.",
    "RQP": "Time / (3BV/s). Lower is better.",
    "QG": "Time^1.7 / 3BV. Lower is better.",
    "ZiNi": "Clicks needed with flags and chords, using the greedy ZiNi method.",
    "Human ZiNi": "ZiNi, but all openings are clicked first.",
    "Shortest found": "Best route found after many tries. There can be a shorter one.",
    "ZiNi efficiency": "ZiNi / your clicks.",
    "Top efficiency": "3BV / shortest route found.",
    "Efficiency": "3BV / clicks. Also called IOE.",
    "Clicks": "All clicks on the board, including wasted ones.",
    "Clicks/s": "Clicks per second.",
    "Opened": "Left clicks that opened a square.",
    "Chords": "Clicks on a number to open the squares around it.",
    "Flags": "Flags placed.",
    "Flags removed": "Flags taken off again.",
    "Wrong flags": "Flags placed on a square without a mine.",
    "Wasted clicks": "Clicks that did nothing.",
    "Correctness": "Useful clicks / all clicks.",
    "Throughput": "3BV / useful clicks.",
    "Openings": "Number of empty areas.",
    "Islands": "Groups of numbers not touched by an opening.",
    "Biggest opening": "Squares in the largest opening.",
    "Density": "Mines / squares. Beginner 12%, Intermediate 16%, Expert 21%.",
    "3BV per square": "3BV / safe squares.",
    "Highest number": "Highest number on the board.",
    "Mouse path": "Distance the mouse moved, in squares.",
    "Path straightness": "Straight distance between clicks / distance moved.",
    "Mouse speed": "Squares per second while moving.",
    "Standing still": "Time the mouse wasn't moving.",
    "Time per move": "Average time between useful clicks.",
    "Longest pause": "Longest time between two useful clicks.",
    "Speed by thirds": "3BV/s in the first, second and last third.",
    "Guesses": "Moves that could have been a mine.",
    "Forced guesses": "Guesses with no safe square on the board.",
    "Avoidable guesses": "Guesses while there was a safe square.",
    "Luck": "Chance to survive all your guesses.",
    "Best possible luck": "The same, if you had always picked the safest square.",
    "Riskiest move": "Highest mine chance you clicked.",
  };
  const pct = (v, d = 0) => (v * 100).toFixed(d) + "%", sec = (ms) => (ms / 1000).toFixed(2) + "s";
  const where = (r, i) => `row ${Math.floor(i / r.w) + 1}, column ${(i % r.w) + 1}`;

  // plain numbers about the board and the way it was played
  function measure(r) {
    const b = ZiNi.read(r.w, r.h, r.mines), opened = new Set(), done = new Set(), size = r.w * r.h, safe = size - r.mines.length;
    const mine = (i) => b.mine[i] === 1, inside = (x, y) => x >= 0 && y >= 0 && x < r.w && y < r.h, at = (x, y) => Math.floor(y) * r.w + Math.floor(x);
    const progress = [];
    for (const a of r.actions) { for (const [i] of a.c || []) { opened.add(i); if (b.unit[i] >= 0) done.add(b.unit[i]); } progress.push([a.t, done.size]); }
    // openings and the squares each one gives away; numbers left over form islands
    const empty = b.units.filter((i) => !b.num[i]), given = new Map(), covered = new Set();
    for (let i = 0; i < size; i++) if (!mine(i) && !b.num[i]) { const s = given.get(b.unit[i]) || given.set(b.unit[i], new Set()).get(b.unit[i]); [i, ...b.near[i]].forEach((c) => { s.add(c); covered.add(c); }); }
    const alone = new Set([...Array(size).keys()].filter((i) => !mine(i) && !covered.has(i)));
    let islands = 0;
    for (const start of alone) { islands++; const stack = [start]; alone.delete(start); while (stack.length) for (const c of b.near[stack.pop()]) if (alone.delete(c)) stack.push(c); }
    const counts = Array(9).fill(0); for (let i = 0; i < size; i++) if (!mine(i)) counts[b.num[i]]++;

    const of = (kind) => r.actions.filter(kind).length, path = r.path.filter((p) => p[0] <= r.ms), heat = Array(size).fill(0);
    let distance = 0, still = 0, presses = 1;
    path.forEach(([t, x, y, held], k) => {
      const [u, x2, y2, now] = path[k + 1] || [r.ms, x, y, held], gap = u - t;
      distance += Math.hypot(x2 - x, y2 - y); if (gap > 100) still += gap;
      if (inside(x, y)) heat[at(x, y)] += gap;
      if (!held && now && u > 0 && inside(x2, y2)) presses++;
    });
    let direct = 0, longest = null;
    r.actions.forEach((a, k) => {
      if (!k) return;
      const p = r.actions[k - 1];
      direct += Math.hypot((a.i % r.w) - (p.i % r.w), Math.floor(a.i / r.w) - Math.floor(p.i / r.w));
      if (!longest || a.t - p.t > longest.ms) longest = { ms: a.t - p.t, t: a.t, i: a.i };
    });
    const solved = (t) => progress.filter((p) => p[0] <= t).at(-1)?.[1] || 0, third = r.ms / 3;
    return {
      board: b, bbbv: b.units.length, done: done.size, opened: opened.size, safe, openings: empty.length, islands, biggest: Math.max(0, ...[...given.values()].map((s) => s.size)), counts,
      useful: r.actions.length, clicks: Math.max(presses, r.actions.length), opens: of((a) => a.a === "o"), chords: of((a) => a.a === "c"), flags: of((a) => a.a === "f" && a.on), unflags: of((a) => a.a === "f" && !a.on),
      wrong: of((a) => a.a === "f" && a.on && !mine(a.i)), distance, direct, still, heat, longest,
      thirds: [solved(third), solved(2 * third) - solved(third), done.size - solved(2 * third)].map((n) => n / (third / 1000)),
    };
  }

  const list = (rows) => `<dl>${rows.filter(Boolean).map(([term, value]) => `<div><dt tabindex="0" data-tip="${term}">${term}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  const group = (title, rows, extra = "") => `<article class="reveal"><h3>${title}</h3>${list(rows)}${extra}</article>`;

  // el: where to draw; go(ms): jump to a moment, on the replay page
  function show(el, r, go) {
    const m = measure(r), s = r.ms / 1000, speed = m.done / s, loser = !r.won;
    el.hidden = false; clearInterval(el.timer);
    el.innerHTML = `<h2>${"Stats"}</h2><p class="say">Hover or tap a term for an explanation.</p><div class="cards">
      ${group("Result", [["Time", sec(r.ms)], ["3BV", r.won ? m.bbbv : `${m.done} / ${m.bbbv}`], ["3BV/s", speed.toFixed(2)], ["Difficulty", Difficulty.text(r.won ? Difficulty.earned(r.w, r.h, r.mines.length, m.bbbv) : Difficulty.score(r.w, r.h, r.mines.length))], loser && m.done && ["Estimated time", sec((r.ms * m.bbbv) / m.done)], loser && ["Cleared", pct(m.opened / m.safe)],
        r.won && ["RQP", (s / speed).toFixed(2)], r.won && ["QG", (s ** 1.7 / m.bbbv).toFixed(2)], ["Speed by thirds", m.thirds.map((v) => v.toFixed(1)).join(" · ")]])}
      <article class="reveal zini${r.w > 16 ? " wide" : ""}"><h3>ZiNi</h3><p>Loading…</p></article>
      ${group("Clicks", [["Clicks", m.clicks], ["Clicks/s", (m.clicks / s).toFixed(2)], ["Efficiency", pct(m.done / m.clicks)], ["Correctness", pct(m.useful / m.clicks)], ["Throughput", (m.done / m.useful).toFixed(2)], ["Opened", m.opens], ["Chords", m.chords], ["Flags", m.flags], ["Flags removed", m.unflags], ["Wrong flags", m.wrong], ["Wasted clicks", m.clicks - m.useful]])}
      <article class="reveal guesses"><h3>Guesses</h3><p>Loading…</p></article>
      ${group("Board", [["Openings", m.openings], ["Islands", m.islands], ["Biggest opening", m.biggest], ["Density", pct(r.mines.length / (r.w * r.h), 1)], ["3BV per square", (m.bbbv / m.safe).toFixed(2)], ["Highest number", m.counts.findLastIndex((n) => n > 0)]],
        `<p class="nums">${m.counts.slice(1).map((n, k) => `<span><i style="--g:${k}"></i>${n}</span>`).join("")}</p>`)}
      ${group("Mouse", [["Mouse path", m.distance.toFixed(0) + " squares"], m.longest && m.distance > 0 && ["Path straightness", pct(Math.min(1, m.direct / m.distance))], r.ms - m.still > 300 && ["Mouse speed", (m.distance / ((r.ms - m.still) / 1000)).toFixed(1) + " sq/s"], ["Standing still", sec(m.still)], m.longest && ["Time per move", sec(r.actions.at(-1).t / (r.actions.length - 1))], m.longest && ["Longest pause", `${sec(m.longest.ms)}${go ? ` <button data-t="${m.longest.t - m.longest.ms}">See it</button>` : ""}`]],
        `<p>Heatmap</p><div class="heat" style="--w:${r.w}">${m.heat.map((t) => `<i style="opacity:${Math.sqrt(t / Math.max(1, ...m.heat)).toFixed(2)}"></i>`).join("")}</div>`)}
    </div>`;
    fade(el); reveal(el);
    el.onclick = (e) => { const t = e.target.closest("[data-t]")?.dataset.t; if (t !== undefined && go) go(Number(t)); };

    el.worker?.terminate();
    const worker = (el.worker = new Worker("/js/worker.js"));
    worker.onmessage = ({ data }) => {
      if (!el.isConnected) return worker.terminate();
      if (data.zini) zini($(".zini", el), el, r, m, data.zini);
      if (data.guesses) { guesses($(".guesses", el), r, data.guesses, go); worker.terminate(); }
    };
    worker.onerror = () => { for (const p of el.querySelectorAll(".zini>p,.guesses>p")) p.textContent = "Could not be calculated."; };
    worker.postMessage({ w: r.w, h: r.h, mines: r.mines, actions: r.actions });
  }

  /* every guess, on the board it was made on */
  function guesses(box, r, g, go) {
    const list2 = g.moves, avoidable = list2.filter((x) => !x.forced), worst = list2.reduce((a, x) => (x.risk > (a?.risk || 0) ? x : a), null);
    const lost = list2.length && !list2.at(-1).survived, bestLuck = list2.reduce((p, x) => p * (1 - x.best), 1);
    box.innerHTML = `<h3>Guesses</h3>${list([["Guesses", list2.length], ["Forced guesses", list2.length - avoidable.length], ["Avoidable guesses", avoidable.length], ["Luck", pct(g.luck, g.luck < 0.1 ? 2 : 0)], list2.length && ["Best possible luck", pct(bestLuck, bestLuck < 0.1 ? 2 : 0)], worst && ["Riskiest move", pct(worst.risk)]])}
      ${list2.length || g.skipped ? "" : "<p>No guesses.</p>"}${g.skipped ? `<p>${g.skipped} ${g.skipped === 1 ? "move was" : "moves were"} too complex to check.</p>` : ""}
      ${list2.length ? `<div class="row"><button data-g="-1">Previous</button><button data-g="1">Next</button>${go ? '<button data-g="see">See it in the replay</button>' : ""}</div><div class="read" aria-live="polite"></div><div class="scroll"><div class="frame"><div class="grid odds"></div></div></div><p>Mine chance in %. Green is safe, yellow is your click.</p>` : ""}`;
    if (!list2.length) return;
    box.classList.toggle("wide", r.w > 16);
    const grid = $(".grid", box); let k = lost ? list2.length - 1 : 0;
    $(".frame", box).style.setProperty("--cell", Math.max(10, Math.min(28, Math.floor((box.clientWidth - 46) / (r.w + 1.5)))) + "px");
    const show = () => {
      const x = list2[k], view = Board.view(r.w, r.h), flags = new Set(x.flags), free = x.odds.flatMap((p, i) => (p !== null && !flags.has(i) ? [i] : []));
      view.cells = x.cells; view.flags = flags; Board.build(grid, view);
      free.forEach((i) => { const c = grid.children[i], p = x.odds[i]; c.style.setProperty("--risk", (p * 75).toFixed(0)); c.textContent = p > 0 && p < 0.01 ? "<1" : Math.round(p * 100); if (p < 1e-9) c.classList.add("sure"); });
      grid.children[x.i].classList.add("took");
      const sure = x.odds.filter((p) => p !== null && p < 1e-9).length, lowest = x.odds.flatMap((p, i) => (p !== null && Math.abs(p - x.best) < 1e-9 ? [i] : [])), spot = lowest.sort((a, b) => Math.hypot((a % r.w) - (x.i % r.w), Math.floor(a / r.w) - Math.floor(x.i / r.w)) - Math.hypot((b % r.w) - (x.i % r.w), Math.floor(b / r.w) - Math.floor(x.i / r.w)))[0];
      const verdict = x.risk > 1 - 1e-9 ? "This was a certain mine." : sure ? `${sure} safe ${sure === 1 ? "square" : "squares"} on the board, nearest: ${where(r, spot)}.` : x.risk - x.best > 0.005 ? `Forced guess, but ${where(r, spot)} was only ${pct(x.best)}.` : "Forced guess, best odds.";
      $(".read", box).innerHTML = `<b>Guess ${k + 1} of ${list2.length}</b>, at ${sec(x.t)}: ${x.chord ? "a chord on" : ""} ${where(r, x.i)}, ${pct(x.risk)} chance of a mine. ${verdict} <b>${x.survived ? "Survived." : "Mine."}</b>`;
      box.querySelector("[data-g='-1']").disabled = !k; box.querySelector("[data-g='1']").disabled = k === list2.length - 1;
    };
    $(".row", box).onclick = (e) => { const d = e.target.dataset.g; if (!d) return; if (d === "see") return go(Math.max(0, list2[k].t - 700)); k += Number(d); show(); };
    show();
  }

  // the route of the shortest run plays right here
  function zini(box, el, r, m, z) {
    const n = z.best.length;
    box.innerHTML = `<h3>ZiNi</h3>${list([["ZiNi", z.zini], ["Human ZiNi", z.human], ["Shortest found", `${n} clicks`], ["Top efficiency", pct(z.bv / n)], r.won && ["ZiNi efficiency", pct(z.zini / m.clicks)]])}
      <div class="row"><button data-z="0">Start</button><button data-z="-1">Back</button><button data-z="1">Next</button><button data-z="play">Play the route</button></div><p class="step" aria-live="polite"></p><div class="scroll"><div class="frame"><div class="grid"></div></div></div>`;
    const grid = $(".grid", box), button = $("[data-z=play]", box);
    $(".frame", box).style.setProperty("--cell", Math.max(10, Math.min(24, Math.floor((box.clientWidth - 40) / (r.w + 1.5)))) + "px");
    let step = 0;
    const draw = () => {
      const view = Board.view(r.w, r.h), reveal = (i) => { const stack = [i]; while (stack.length) { const j = stack.pop(); if (view.cells[j] !== null || m.board.mine[j]) continue; view.cells[j] = m.board.num[j]; if (!m.board.num[j]) stack.push(...m.board.near[j]); } };
      for (const [kind, i] of z.best.slice(0, step)) { if (kind === "flag") view.flags.add(i); else if (kind === "open") reveal(i); else m.board.near[i].forEach(reveal); }
      if (grid.children.length) Board.draw(grid, view); else Board.build(grid, view);
      $(".now", grid)?.classList.remove("now");
      const move = z.best[step - 1];
      if (move) grid.children[move[1]].classList.add("now");
      $(".step", box).textContent = move ? `Click ${step} of ${n}: ${move[0]} ${where(r, move[1])}` : `${n} clicks`;
    };
    const stop = () => { clearInterval(el.timer); el.timer = 0; button.textContent = "Play the route"; };
    $(".row", box).onclick = (e) => {
      const z = e.target.dataset.z; if (z === undefined) return;
      if (z === "play") {
        if (el.timer) return stop();
        if (step === n) step = 0;
        button.textContent = "Pause";
        el.timer = setInterval(() => { if (!el.isConnected) return clearInterval(el.timer); step++; draw(); if (step >= n) stop(); }, 220);
        return;
      }
      stop(); step = z === "0" ? 0 : Math.max(0, Math.min(n, step + Number(z))); draw();
    };
    draw();
  }

  /* one tooltip for the whole page; it follows hover, keyboard focus and taps */
  if (typeof document !== "undefined") {
    const tip = document.createElement("div"); tip.id = "tip"; tip.hidden = true; tip.setAttribute("role", "tooltip"); document.body.append(tip);
    const over = (e) => {
      const term = e.target.closest?.("[data-tip],[data-say]"); tip.hidden = !term; if (!term) return;
      tip.textContent = term.dataset.say || TIPS[term.dataset.tip]; term.setAttribute("aria-describedby", "tip");
      const b = term.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - tip.offsetWidth - 8, b.left)) + "px";
      tip.style.top = (b.top > tip.offsetHeight + 12 ? b.top - tip.offsetHeight - 6 : b.bottom + 6) + "px";
    };
    for (const type of ["mouseover", "focusin", "click"]) document.addEventListener(type, over);
    for (const type of ["scroll", "hashchange"]) addEventListener(type, () => (tip.hidden = true), true);
  }
  function hide(el) { el.worker?.terminate(); clearInterval(el.timer); el.timer = 0; el.hidden = true; el.replaceChildren(); }
  return { show, hide, measure, TIPS };
})();
if (typeof module !== "undefined") module.exports = Stats;
