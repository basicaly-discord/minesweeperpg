"use strict";
const $ = (s, root = document) => root.querySelector(s);
const icon = (name) => `<svg class="ico" viewBox="0 0 256 256" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const SIZES = { small: { name: "Small 9×9", w: 9, h: 9, m: 10 }, medium: { name: "Medium 16×16", w: 16, h: 16, m: 40 }, wide: { name: "Wide 30×16", w: 30, h: 16, m: 99 } };

/* ---------- what is remembered, on this device only ---------- */
const store = {
  data: { skills: {}, learned: {}, cleared: {}, misses: [], theme: "dark", sound: false, size: "small" },
  load() { try { Object.assign(this.data, JSON.parse(localStorage.getItem("bvforge.learn") || "{}")); } catch {} },
  save() { try { localStorage.setItem("bvforge.learn", JSON.stringify(this.data)); } catch {} },
  skill(id) { return (this.data.skills[id] ||= { ok: 0, miss: 0, ms: 0, recent: [] }); },
  // positions you got wrong, kept so the drill can bring them back
  remember(game, known, skill) {
    const m = { w: game.w, h: game.h, mine: [...game.mine], open: [...game.open], known: [...known], skill };
    this.data.misses = [...this.data.misses.filter((x) => x.open.join() !== m.open.join()), m].slice(-20); this.save();
  },
  grade(id, ok, ms) {
    const s = this.skill(id); s[ok ? "ok" : "miss"]++; s.ms += Math.min(ms, 60000);
    s.recent = [...s.recent, ok ? 1 : 0].slice(-20); this.save();
  },
  // share of the last twenty chances taken, or null before there are three
  score(id) { const r = this.data.skills[id]?.recent || []; return r.length < 3 ? null : r.reduce((a, b) => a + b, 0) / r.length; },
  weakest() { return Object.keys(SKILLS).filter((k) => this.score(k) !== null && this.score(k) < 0.9).sort((a, b) => this.score(a) - this.score(b)).map((id) => ({ id, name: SKILLS[id] })); },
};

/* ---------- a soft optional chime ---------- */
let audio;
function chime(kind) {
  if (!store.data.sound) return;
  audio ||= new AudioContext();
  const notes = { good: [523, 659], done: [523, 659, 784, 1047], soft: [220] }[kind];
  notes.forEach((f, k) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + k * 0.09;
    o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.55);
  });
}

/* ---------- board makers that never freeze the page ---------- */
let making = 0;
function makeBoard(size, want, done) {
  const job = ++making, s = SIZES[size]; let rounds = 0;
  (function step() {
    if (job !== making) return;
    const found = Solver.generate(s.w, s.h, s.m, want, s.w > 9 ? 4 : 20);
    if (found) done(found); else if (++rounds < 400) setTimeout(step, 0); else done(Solver.generate(s.w, s.h, s.m, null, 400));
  })();
}
const fit = (el) => el.style.setProperty("--fit", `${Math.max(20, Math.min(el.game_w > 9 ? 34 : 48, Math.floor((Math.min(document.documentElement.clientWidth, 1100) - 48) / el.game_w)))}px`);
const sized = (el, w) => { el.game_w = w; fit(el); };
addEventListener("resize", () => document.querySelectorAll(".board").forEach((b) => b.game_w && fit(b)));

const skillName = (id) => SKILLS[id] || id;
const patternById = (id) => PATTERNS.find((p) => p.id === id);
// the pattern that teaches a technique, for links from scores
const teaches = (skill) => patternById(skill) || PATTERNS.find((p) => p.skill === skill);
const GOAL = 5; // real boards in a pack
// a still picture of a position; step marks what has been proven so far
function preview(l, step) {
  const g = l.game;
  return `<div class="board still" style="--w:${g.w};--fit:${g.w > 5 ? 26 : 30}px" role="img" aria-label="Preview of the pattern">${g.mine.map((_, i) => {
    const open = g.open[i], n = open ? Solver.number(g, i) : 0, flag = l.flags.includes(i) || step?.mines.includes(i), safe = step?.safe.includes(i);
    const glyph = flag ? 9 : n ? n - 1 : null;
    return `<span class="cell${open ? " open" : ""}${glyph === null ? "" : " glyph"}${step?.from.includes(i) ? " look" : ""}${safe ? " yes" : ""}"${glyph === null ? "" : ` style="--g:${glyph}"`}></span>`;
  }).join("")}</div>`;
}
function card(p) {
  const learned = Boolean(store.data.learned[p.id]), cleared = Math.min(GOAL, store.data.cleared[p.id] || 0), done = (learned ? 1 : 0) + cleared;
  const tone = p.level < 4 ? "easy" : p.level < 6 ? "mid" : "hard";
  const state = done === 0 ? "Not started" : done > GOAL ? "Complete" : `${cleared} of ${GOAL} boards`;
  return `<article class="pack" data-id="${p.id}"><header><h3>${p.name}</h3><a class="play" href="#/${learned ? "practice" : "learn"}/${p.id}">${icon("play")} ${learned ? "Practice" : "Try it"}</a></header>
    <p>${p.short}</p>
    <div class="explain"><div class="preview"></div><div class="box"><p class="text" aria-live="polite">${p.idea}</p>
      <div class="stepper"><button data-move="-1" aria-label="Previous step">${icon("back")}</button><span class="at"></span><button data-move="1" class="next">Show me</button></div></div></div>
    <div class="bar"><i style="width:${Math.round((100 * done) / (GOAL + 1))}%"></i></div>
    <footer><span>Lesson + ${GOAL} boards</span><span class="pips ${tone}" role="img" aria-label="Difficulty ${p.level} of 8">${Array.from({ length: 8 }, (_, k) => `<i${k < p.level ? ' class="on"' : ""}></i>`).join("")}</span><span class="state">${state}</span></footer>
    ${learned ? `<a class="again" href="#/learn/${p.id}">Lesson again</a>` : ""}</article>`;
}
// makes a card's explanation step through the proof
function explainer(el, p) {
  const l = Lesson.build(p.boards[0]), steps = Lesson.steps(p.boards[0]);
  let at = 0;
  const show = () => {
    $(".preview", el).innerHTML = preview(l, at ? steps[at - 1] : null);
    $(".text", el).textContent = at ? steps[at - 1].text : p.idea;
    $(".at", el).textContent = at ? `Step ${at} of ${steps.length}` : "The idea";
    $("[data-move='-1']", el).disabled = !at;
    $(".next", el).textContent = !at ? "Show me" : at === steps.length ? "Start over" : "Next";
  };
  el.addEventListener("click", (e) => { const b = e.target.closest("[data-move]"); if (!b) return; at = (at + Number(b.dataset.move) + steps.length + 1) % (steps.length + 1); show(); });
  show();
}

const pick = (id, list, now) => `<div class="seg" role="group" id="${id}">${list.map(([v, label]) => `<button data-v="${v}" aria-pressed="${v === now}">${label}</button>`).join("")}</div>`;

/* ---------- pages ---------- */
const pages = {
  // the front page: one pack per pattern, a lesson followed by five real boards
  learn(main, id) {
    const p = patternById(id);
    if (!p) {
      const weak = store.weakest()[0];
      const levels = [["Easy", 1, 3], ["Medium", 4, 5], ["Hard", 6, 8]];
      main.innerHTML = `<div class="shelf"><h1>Patterns</h1><p class="lead">Easy to hard. Step through how each one works, try it yourself, then meet it on ${GOAL} real boards.</p>
        <p class="count">${icon("grid")} ${PATTERNS.length} patterns${weak ? ` · <a href="#/practice/${teaches(weak.id).id}">${weak.name} could use some work</a>` : ""}</p>
        ${levels.map(([name, from, to]) => `<h2>${name}</h2><div class="packs">${PATTERNS.filter((x) => x.level >= from && x.level <= to).map(card).join("")}</div>`).join("")}</div>`;
      main.querySelectorAll(".pack").forEach((el) => explainer(el, patternById(el.dataset.id)));
      return;
    }
    const next = PATTERNS[PATTERNS.indexOf(p) + 1];
    main.innerHTML = `<a class="back" href="#/learn">${icon("back")} All patterns</a><h1>${p.name}</h1><p class="lead">${p.idea}</p>
      <div class="tools">${pick("mode", [["open", "Open safe"], ["flag", `${icon("flag")} Flag mine`]], "open")}<button id="hint">${icon("bulb")} Hint</button><button id="again">${icon("shuffle")} Turn it around</button></div>
      <div class="stage"><div id="b"></div></div><p id="say" class="say" aria-live="polite"></p>
      <div class="tools" id="after" hidden><a class="btn go" href="#/practice/${p.id}">Try it on a real board</a>${next ? `<a class="btn" href="#/learn/${next.id}">Next: ${next.name}</a>` : ""}</div>`;
    let lesson, found, way = 0, which = 0;
    const say = (text, tone = "") => { const s = $("#say", main); s.textContent = text; s.className = "say " + tone; };
    const left = () => [...lesson.safe, ...lesson.mines].filter((i) => !found.has(i));
    const answer = (i, asMine) => {
      if (found.has(i) || lesson.flags.includes(i)) return;
      const right = asMine ? lesson.mines.has(i) : lesson.safe.has(i);
      if (!right) {
        board.mark([i], "no", 500); chime("soft");
        return say(lesson.mines.has(i) || lesson.safe.has(i) ? `Look again: that one is ${asMine ? "safe, not a mine" : "a mine"}.` : "The numbers cannot prove that square either way. Pick one they can.", "warn");
      }
      found.add(i); chime("good");
      if (asMine) board.flags.add(i); else lesson.game.open[i] = 1;
      board.draw(); board.mark([i], "yes", 700);
      if (left().length) return say(`Yes. ${left().length} more to prove.`, "good");
      store.data.learned[p.id] = true; store.save(); chime("done"); say(`That is ${p.name}. You proved every square.`, "good"); $("#after", main).hidden = false;
    };
    const board = new Board($("#b", main), { open: (i) => answer(i, false), flag: (i) => answer(i, true), chord: () => {} });
    const start = () => {
      lesson = Lesson.build(Lesson.turn(p.boards[which % p.boards.length], way)); found = new Set();
      sized(board.el, lesson.game.w); board.set(lesson.game, new Set(lesson.flags)); $("#after", main).hidden = true;
      say(`Prove ${lesson.safe.size + lesson.mines.size} square${lesson.safe.size + lesson.mines.size === 1 ? "" : "s"}.`);
    };
    $("#mode", main).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; board.flagMode = b.dataset.v === "flag"; [...b.parentNode.children].forEach((x) => x.setAttribute("aria-pressed", x === b)); };
    $("#hint", main).onclick = () => { const d = Solver.explain(lesson.game, left()[0], new Set(board.flags)); say("Look at the marked numbers."); if (d) board.mark(d.from, "look", 1600); };
    $("#again", main).onclick = () => { way = (way + 1 + Math.floor(Math.random() * 6)) % 8; which++; start(); };
    start();
  },

  practice(main, id) {
    // a pattern is practised through the technique behind it
    const chosen = patternById(id), want = chosen?.skill || null;
    main.innerHTML = `<h1>Practice${chosen ? `: ${chosen.name}` : ""}</h1><p class="lead">${want ? `A real, random board that calls for ${skillName(want)}. No guessing needed.` : "A real board that never forces a guess."}</p>
      <div class="tools"><select id="want" aria-label="Pattern"><option value="">Any pattern</option>${PATTERNS.map((p) => `<option value="${p.id}" ${p.id === chosen?.id ? "selected" : ""}>${p.name}</option>`).join("")}</select>
        <select id="size" aria-label="Board size">${Object.entries(SIZES).map(([k, s]) => `<option value="${k}" ${k === store.data.size ? "selected" : ""}>${s.name}</option>`).join("")}</select>
        <button id="new">${icon("shuffle")} New board</button><button id="hint">${icon("bulb")} Hint</button><button id="flagmode" aria-pressed="false">${icon("flag")} Flag mode</button></div>
      <div class="status"><span id="left"></span><span id="clock">0s</span><span id="score"></span></div>
      <div class="stage"><div id="b"></div></div><p id="say" class="say" aria-live="polite"></p><div id="after" class="summary" hidden></div>`;
    let game, over, since, begun, hinted, log, clock;
    const say = (text, tone = "") => { const s = $("#say", main); s.textContent = text; s.className = "say " + tone; };
    const note = (skill, ok) => { store.grade(skill, ok, Date.now() - since); (log[skill] ||= [0, 0])[ok ? 0 : 1]++; };
    const status = () => {
      $("#left", main).textContent = `${game.mine.filter(Boolean).length - board.flags.size} mines`;
      const [ok, miss] = Object.values(log).reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0]);
      $("#score", main).textContent = ok + miss ? `${Math.round((100 * ok) / (ok + miss))}% proven moves` : "";
    };
    // only flags that are right count as knowledge
    const known = () => new Set([...board.flags].filter((i) => game.mine[i]));
    const finish = () => {
      over = true; clearInterval(clock); chime("done");
      // a cleared board counts for the pack it was made for
      if (chosen) { store.data.cleared[chosen.id] = (store.data.cleared[chosen.id] || 0) + 1; store.save(); }
      game.mine.forEach((m, i) => m && board.flags.add(i)); board.draw(); status();
      say("Board cleared. Nice and steady.", "good");
      const rows = Object.entries(log).sort((a, b) => b[1][1] - a[1][1]);
      $("#after", main).hidden = false;
      $("#after", main).innerHTML = `<b>What you met</b><ul>${rows.map(([k, [ok, miss]]) => `<li><span>${skillName(k)}</span><span>${ok} right${miss ? `, ${miss} missed` : ""}</span></li>`).join("")}</ul><button class="go" id="next">Another board</button>`;
      $("#next", main).onclick = start;
    };
    // grades one attempt to open some squares, then opens them unless one is a mine
    const tryOpen = (list) => {
      if (over) return;
      const targets = list.filter((i) => !game.open[i] && !board.flags.has(i)); if (!targets.length) return;
      const proofs = targets.map((i) => Solver.explain(game, i, known()));
      const bad = targets.findIndex((i) => game.mine[i]);
      const proof = bad >= 0 ? proofs[bad] : proofs.find(Boolean);
      if (bad >= 0) {
        const d = proof || anyProof();
        if (d) { note(d.id, false); store.remember(game, known(), d.id); board.mark(d.from, "look", 2600); say(proof ? `That was a mine, and ${skillName(d.id)} shows it. Look at the marked numbers, then flag it.` : `That was a guess. There is a sure move with ${skillName(d.id)} at the marked numbers.`, "warn"); }
        board.mark([targets[bad]], "no", 900); chime("soft"); since = Date.now(); return status();
      }
      if (proof) { if (!hinted) note(proof.id, true); say(""); }
      else { const d = anyProof(); if (d) { note(d.id, false); store.remember(game, known(), d.id); say(`Safe, but that was luck. ${skillName(d.id)} had a sure move.`, "warn"); } }
      targets.forEach((i) => Solver.reveal(game, i)); hinted = false; since = Date.now(); chime("good");
      board.draw(); status();
      if (game.mine.every((m, i) => m || game.open[i])) finish();
    };
    const anyProof = () => Solver.deduce(game, known()).find((d) => d.safe.length || d.mines.some((m) => !board.flags.has(m)));
    const board = new Board($("#b", main), {
      open: (i) => tryOpen([i]),
      chord: (i) => { const near = Solver.around(game, i); if (near.filter((j) => board.flags.has(j)).length === Solver.number(game, i)) tryOpen(near); },
      flag: (i) => {
        if (over || game.open[i]) return;
        if (board.flags.has(i)) board.flags.delete(i);
        else {
          const d = Solver.explain(game, i, known());
          board.flags.add(i);
          if (d && d.mine) { if (!hinted) note(d.id, true); hinted = false; since = Date.now(); say(""); }
          else say("That flag is not proven yet.", "warn");
        }
        board.draw(); status();
      },
    });
    const start = () => {
      clearInterval(clock); over = true; say("Mixing a board…"); $("#after", main).hidden = true;
      const size = store.data.size;
      makeBoard(size, want, ({ game: g }) => {
        if (!main.contains(board.el)) return;
        game = g; log = {}; hinted = false; over = false; begun = since = Date.now();
        Solver.reveal(game, game.start); sized(board.el, game.w); board.set(game); status(); say("The first space is open. Take your time.");
        clearInterval(clock); $("#clock", main).textContent = "0s";
        clock = setInterval(() => { if (!main.contains(board.el)) return clearInterval(clock); $("#clock", main).textContent = `${Math.floor((Date.now() - begun) / 1000)}s`; }, 500);
      });
    };
    $("#new", main).onclick = start;
    $("#want", main).onchange = (e) => (location.hash = "#/practice" + (e.target.value ? "/" + e.target.value : ""));
    $("#size", main).onchange = (e) => { store.data.size = e.target.value; store.save(); start(); };
    $("#flagmode", main).onclick = (e) => { board.flagMode = !board.flagMode; e.currentTarget.setAttribute("aria-pressed", board.flagMode); };
    $("#hint", main).onclick = () => {
      if (over) return;
      const d = anyProof(); if (!d) return;
      hinted = true; board.mark(d.from, "look", 2600); say(`${skillName(d.id)}: look at the marked numbers.`);
    };
    start();
  },

  // one position, one proof, as many as you like. Weak patterns come up more often.
  drill(main) {
    main.innerHTML = `<h1>Quick drill</h1><p class="lead">Find one square you can prove, safe or mine. Your weak patterns come up more often, and positions you missed come back.</p>
      <div class="tools">${pick("mode", [["open", "It is safe"], ["flag", `${icon("flag")} It is a mine`]], "open")}<button id="skip">Show me</button></div>
      <div class="status"><span id="ask"></span><span id="streak">Streak 0</span></div><div class="stage"><div id="b"></div></div><p id="say" class="say" aria-live="polite"></p>`;
    let game, known, want, since, busy = true, streak = 0, again = null, turns = 0;
    const say = (text, tone = "") => { const s = $("#say", main); s.textContent = text; s.className = "say " + tone; };
    const choose = () => {
      const pool = Object.keys(SKILLS).filter((k) => k !== "clear" && k !== "count").flatMap((k) => Array(1 + Math.round(4 * (1 - (store.score(k) ?? 0.5)))).fill(k));
      return pool[Math.floor(Math.random() * pool.length)];
    };
    const targets = () => { const all = Solver.deduce(game, known), mine = all.filter((d) => d.id === want); return mine.length ? mine : all; };
    const end = (ok) => {
      busy = true; streak = ok ? streak + 1 : 0; $("#streak", main).textContent = `Streak ${streak}`;
      store.grade(want, ok, Date.now() - since);
      if (again && ok) { store.data.misses = store.data.misses.filter((m) => m !== again); store.save(); }
      if (!again && !ok) store.remember(game, known, want);
      setTimeout(next, ok ? 900 : 2600);
    };
    const show = () => { const d = targets()[0]; board.mark(d.from, "look"); board.mark(d.safe, "yes"); board.mark(d.mines, "mine-here"); };
    const answer = (i, asMine) => {
      if (busy || game.open[i]) return;
      const d = Solver.explain(game, i, known);
      if (d && d.mine === asMine) { board.mark([i], "yes"); chime("good"); say(`Proven with ${skillName(d.id)}.`, "good"); want = d.id; return end(true); }
      board.mark([i], "no", 600); chime("soft"); show(); say(`Not that one. Here is the ${skillName(want)}: green is safe, red outline is a mine.`, "warn"); end(false);
    };
    const board = new Board($("#b", main), { open: (i) => answer(i, false), flag: (i) => answer(i, true), chord: () => {} });
    const next = () => {
      if (!main.contains(board.el)) return;
      busy = true; say("Finding a position…"); want = choose(); again = null;
      const show_it = (g, knows, label) => {
        game = g; known = new Set(knows); sized(board.el, game.w); board.set(game, new Set(knows));
        $("#ask", main).textContent = label; say(""); since = Date.now(); busy = false;
      };
      // every third position is one you missed before
      if (++turns % 3 === 0 && store.data.misses.length) {
        again = store.data.misses[0]; want = again.skill;
        return show_it({ w: again.w, h: again.h, mine: again.mine, open: [...again.open] }, again.known, `You missed this one before: ${skillName(want)}`);
      }
      makeBoard("small", want, ({ game: g, moment }) => {
        if (!main.contains(board.el)) return;
        if (!moment) return next();
        show_it({ ...g, open: [...moment.open] }, moment.known, `Look for: ${skillName(want)}`);
      });
    };
    $("#mode", main).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; board.flagMode = b.dataset.v === "flag"; [...b.parentNode.children].forEach((x) => x.setAttribute("aria-pressed", x === b)); };
    $("#skip", main).onclick = () => { if (busy) return; show(); say("Green is safe, red outline is a mine."); end(false); };
    next();
  },

  progress(main) {
    const rows = Object.entries(SKILLS).map(([id, name]) => ({ p: { id, name }, s: store.data.skills[id], score: store.score(id) })).sort((a, b) => (a.score ?? 2) - (b.score ?? 2));
    main.innerHTML = `<h1>Weak spots</h1><p class="lead">From your last 20 chances at each pattern. Saved on this device only.</p><ul class="skills">${rows.map(({ p, s, score }) => `<li><div><b>${p.name}</b><small>${s ? `${s.ok} right, ${s.miss} missed, ${(s.ms / (s.ok + s.miss) / 1000).toFixed(1)}s on average` : "Not seen yet"}</small></div>
      <div class="bar" title="${score === null ? "Needs three tries" : Math.round(score * 100) + "%"}"><i style="width:${Math.round((score ?? 0) * 100)}%"></i></div><span>${score === null ? "—" : Math.round(score * 100) + "%"}</span><a class="btn" href="#/practice/${teaches(p.id).id}">Practice</a></li>`).join("")}</ul>
      <button id="reset">Forget my progress</button>`;
    $("#reset", main).onclick = () => { if (!confirm("Forget all lessons and scores on this device?")) return; store.data.skills = {}; store.data.learned = {}; store.data.cleared = {}; store.data.misses = []; store.save(); render(); };
  },

  about(main) {
    main.innerHTML = `<h1>About</h1><p>BVForge is a quiet place to learn Minesweeper patterns.</p>
      <h2>Controls</h2><p>Click or tap to open. Right click or long press to flag. Click a number to chord. Arrows, Space and F work from the keyboard.</p>
      <h2>What's new in 4.2.0</h2><p>Real Minesweeper tiles, classic numbers only, and a bigger catalogue with step-by-step explanations.</p><h2>In 4.1.0</h2><p>Pattern packs with progress, a new dark look and the classic numbers.</p><h2>In 4.0.0</h2><p>Rebuilt from scratch around lessons, practice boards, a quick drill, weak spots and a second go at positions you missed.</p>
      <h2>Credits</h2><p>Numbers and flag from Minesweeper graphics by <a href="https://commons.wikimedia.org/wiki/File:Minesweeper_1.svg">Kazukiokumura</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, recoloured and shared under the same licence. Icons: <a href="/credits/PHOSPHOR.txt">Phosphor, MIT</a>.</p>`;
  },
};

function look() {
  const theme = store.data.theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  $("#theme").innerHTML = icon(theme === "dark" ? "sun" : "moon"); $("#theme").setAttribute("aria-label", theme === "dark" ? "Light mode" : "Dark mode");
  $("#sound").innerHTML = icon(store.data.sound ? "sound" : "mute"); $("#sound").setAttribute("aria-label", store.data.sound ? "Sound off" : "Sound on");
}
function render() {
  making++;
  const [page, arg] = location.hash.replace(/^#\/?/, "").split("/");
  const main = $("main"), view = document.createElement("div");
  view.className = "page"; main.replaceChildren(view);
  (pages[page] || pages.learn)(view, arg);
  document.querySelectorAll("nav a").forEach((a) => a.setAttribute("aria-current", a.hash === `#/${page || "learn"}` ? "page" : "false"));
  scrollTo(0, 0);
}
store.load();
document.querySelectorAll("[data-ico]").forEach((el) => (el.outerHTML = icon(el.dataset.ico)));
$("#theme").onclick = () => { store.data.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; store.save(); look(); };
$("#sound").onclick = () => { store.data.sound = !store.data.sound; store.save(); look(); chime("good"); };
addEventListener("hashchange", render);
look(); render();
