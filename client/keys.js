"use strict";
// Rebindable keys and mouse buttons, and the page for keys, mouse, sound and effects.
const Keys = (() => {
  // action: [label, default key]
  const ACTIONS = {
    open: ["Open square", "e"], flag: ["Flag", "f"], chord: ["Chord a number", "c"], smart: ["Flag a covered square, chord a number", " "],
    up: ["Move up", "w"], left: ["Move left", "a"], down: ["Move down", "s"], right: ["Move right", "d"],
    restart: ["Restart with a new board", "r"], retry: ["Restart the same board (practice)", "t"],
    beginner: ["Start Beginner", "1"], intermediate: ["Start Intermediate", "2"], expert: ["Start Expert", "3"], ng_beginner: ["Start No Guess Beginner", "4"], ng_intermediate: ["Start No Guess Intermediate", "5"], ng_expert: ["Start No Guess Expert", "6"],
    flagmode: ["Flag mode", "g"], radar: ["Use radar", "x"], bigger: ["Bigger board", "="], smaller: ["Smaller board", "-"], fit: ["Fit board to screen", "0"],
    results: ["Hide the results", "b"], replay: ["Watch the last run", "v"], share: ["Copy the last run's link", "l"],
    mute: ["Sound on or off", "m"], help: ["Show help", "h"], chat: ["Type in chat", "/"],
    play: ["Play", "p"], updates: ["Updates", ""], rules: ["Rules", ""], compete: ["Weekly event", ""], ranks: ["Leaderboards", ""], puzzles: ["Puzzles", ""], tools: ["Tools", ""], quests: ["Quests", ""], friends: ["Friends", ""], profile: ["My profile", ""], history: ["Run history", ""], controls: ["Keys and sound", ""],
  };
  const GROUPS = {
    "On the board": ["open", "flag", "chord", "smart", "up", "left", "down", "right"], "Start and restart": ["restart", "retry", "beginner", "intermediate", "expert", "ng_beginner", "ng_intermediate", "ng_expert"],
    "While playing": ["flagmode", "radar", "bigger", "smaller", "fit", "results", "replay", "share", "mute", "help", "chat"], "Open a page": ["play", "updates", "rules", "compete", "ranks", "puzzles", "tools", "quests", "friends", "profile", "history", "controls"],
  };
  const PAGES = new Set(GROUPS["Open a page"]), MODE_KEYS = new Set(GROUPS["Start and restart"].slice(2)), ANYWHERE = new Set([...PAGES, "mute", "chat"]), MOVES = ["up", "left", "down", "right"];
  /* Mouse buttons work on the board. One button may open (or flag) covered squares and chord numbers, because
     those never meet on the same square. Everything else needs a button of its own. */
  const BUTTONS = { left: "LMB (left)", right: "RMB (right)", middle: "MMB (middle)", back: "Mouse 4 (back)", forward: "Mouse 5 (forward)" }, BUTTON = ["left", "middle", "right", "back", "forward"];
  const MOUSE = { open: "left", flag: "right", chord: "left" }, ON_BOARD = ["open", "flag", "chord", "smart"];
  const mouse = {};
  const FIXED = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "open", F2: "restart" };
  const norm = (k) => (k.length === 1 ? k.toLowerCase() : k);
  let saved = {}; try { saved = JSON.parse(store.get("ms_keys") || "{}") || {}; } catch {}
  const map = Object.fromEntries(Object.entries(ACTIONS).map(([a, [, k]]) => [a, typeof saved[a] === "string" ? saved[a] : Object.values(saved).includes(k) ? "" : k])); // a newer action never takes a key already in use
  const save = () => store.set("ms_keys", JSON.stringify(map));
  let savedMouse = null; try { savedMouse = JSON.parse(store.get("ms_mouse") || "null"); } catch {}
  if (savedMouse && typeof savedMouse === "object") { for (const [a, b] of Object.entries(savedMouse)) if (ACTIONS[a] && BUTTONS[b] && !MOVES.includes(a)) mouse[a] = b; }
  else { // settings from before mouse buttons could be chosen per action
    let old = {}; try { old = JSON.parse(store.get("ms_binds") || "{}") || {}; } catch {}
    const binds = { left: "reveal", right: "flag", chord: "left", ...old };
    Object.assign(mouse, MOUSE); if (binds.left === "flag") mouse.flag = "left"; if (binds.left === "flag" || binds.right === "reveal") mouse.open = binds.left === "flag" ? (binds.right === "reveal" ? "right" : "") : "left";
    if (binds.left !== "flag" && binds.right === "reveal") mouse.flag = ""; mouse.chord = binds.chord === "off" ? "" : binds.chord;
    for (const a of Object.keys(mouse)) if (!mouse[a]) delete mouse[a];
  }
  const share = (a, b) => (a === "chord" && ["open", "flag"].includes(b)) || (b === "chord" && ["open", "flag"].includes(a));
  function setMouse(action, button) {
    if (button) for (const a of Object.keys(mouse)) if (a !== action && mouse[a] === button && !share(a, action)) { delete mouse[a]; toast(`${BUTTONS[button]} was taken from "${ACTIONS[a][0]}".`); }
    if (button) mouse[action] = button; else delete mouse[action];
    store.set("ms_mouse", JSON.stringify(mouse));
  }
  // what a mouse button does on this square
  function pressed(button, open) {
    const on = (a) => mouse[a] === button;
    if (open ? on("chord") || on("smart") : false) return "chord";
    if (!open) { const flips = flagMode && button === "left"; if (on("open")) return flips ? "flag" : "open"; if (on("flag")) return flips ? "open" : "flag"; if (on("smart")) return "flag"; }
    return Object.keys(mouse).find((a) => on(a) && !ON_BOARD.includes(a)) || "";
  }
  const label = (k) => (k === " " ? "Space" : !k ? "None" : k.length === 1 ? k.toUpperCase() : k.replace("Arrow", "Arrow "));
  let waiting = "", usingKeys = false;
  function actionFor(e) {
    const key = norm(e.key), find = (k) => Object.keys(map).find((a) => map[a] && map[a] === k);
    // on a non-Latin layout, fall back to where the key sits
    return find(key) || (/^[^\x00-\x7f]$/.test(key) && /^Key/.test(e.code) ? find(e.code.slice(3).toLowerCase()) : "") || FIXED[e.key];
  }
  function bind(e) {
    e.preventDefault(); e.stopImmediatePropagation();
    const key = norm(e.key);
    if (["Shift", "Control", "Alt", "Meta", "AltGraph", "Dead"].includes(e.key)) return;
    if (key === "Escape") { waiting = ""; return drawPanel(); }
    if (key === "Backspace" || key === "Delete") map[waiting] = "";
    else if (FIXED[e.key] || key === "Tab" || key === "?") return toast(`${label(e.key)} is always reserved. Pick another key.`);
    else { const other = Object.keys(map).find((a) => a !== waiting && map[a] === key); if (other) { map[other] = ""; toast(`${label(key)} was taken from "${ACTIONS[other][0]}".`); } map[waiting] = key; }
    waiting = ""; save(); drawPanel();
  }
  function focus(i) {
    const cells = $("board").children; keyboardCell = i;
    for (const c of cells) c.tabIndex = Number(c.dataset.i) === i ? 0 : -1;
    cells[i].focus({ preventScroll: false }); $("board").setAttribute("aria-activedescendant", "mine-cell-" + i);
  }
  function target() { return !usingKeys && hover >= 0 ? hover : usingKeys || document.activeElement?.closest?.("#board") ? keyboardCell : -1; }
  function run(action, e) {
    const col = keyboardCell % game?.w, go = { up: keyboardCell - game?.w, down: keyboardCell + game?.w, left: col > 0 ? keyboardCell - 1 : -1, right: col < game?.w - 1 ? keyboardCell + 1 : -1 };
    if (action in go) {
      if (!game) return;
      if (!usingKeys && hover >= 0) { usingKeys = true; return focus(hover); } // start from where the mouse is
      usingKeys = true; return validCellIndex(go[action]) ? focus(go[action]) : focus(Math.min(keyboardCell, game.w * game.h - 1));
    }
    if (e.repeat && action !== "bigger" && action !== "smaller") return;
    const i = target(), cell = $("board").children[i], open = cell?.classList.contains("open");
    ({
      open: () => cell && (open ? chord(i) : reveal(i)), flag: () => cell && flag(i), chord: () => cell && chord(i), smart: () => cell && (open ? chord(i) : flag(i)),
      restart: () => restartBoard(), retry: () => retryBoard(), radar: () => $("radar").click(), fit: () => $("fit").click(),
      results: () => { clearBoardEnd(); resetRunResults(); }, replay: () => lastRun() && send("game_get", { id: lastRun() }), share: () => lastRun() && copyRun(lastRun()),
      chat: () => { if (!chatOpen() || document.body.classList.contains("in-run")) $("chat-toggle").click(); $("chattext").focus(); }, flagmode: () => $("flagmode").click(), help: () => $("helpbtn").click(),
      bigger: () => zoom(2), smaller: () => zoom(-2), mute: () => { binds.sfx = binds.sfx === "on" ? "off" : "on"; store.set("ms_binds", JSON.stringify(binds)); toast(binds.sfx === "on" ? "Sound on" : "Sound off"); },
    })[action]?.();
    if (MODE_KEYS.has(action)) { setIntroDone(); newSolo(action); }
    else if (PAGES.has(action)) openTab(action);
  }
  function lastRun() { const id = me?.replays?.[0]?.gameId; if (!id) toast("You have no finished runs yet."); return id; }
  const zoom = (by) => { const z = $("zoom"); z.value = Number(z.value) + by; z.oninput(); };
  document.addEventListener("keydown", (e) => {
    if (waiting) return bind(e);
    if (e.ctrlKey || e.metaKey || e.altKey || !me || $("main").hidden || !$("modal").hidden || document.querySelector("dialog[open]")) return;
    if (e.target.matches("input,select,textarea") || ((e.key === " " || e.key === "Enter") && e.target.closest("button,a,summary"))) return;
    const action = actionFor(e); if (!action || (tab !== "play" && !ANYWHERE.has(action))) return;
    if (/^Arrow/.test(e.key) && !e.target.closest("#board")) return; // arrows scroll the page unless the board has focus
    e.preventDefault(); run(action, e);
  }, true);
  document.addEventListener("pointermove", () => (usingKeys = false), { passive: true });

  function html() {
    const sel = (key, opts) => `<select data-bind="${key}">${opts.map(([o, t]) => `<option value="${o}" ${binds[key] === o ? "selected" : ""}>${t}</option>`).join("")}</select>`;
    const choice = (id, cur, list) => `<select id="${id}">${Object.entries(list).map(([k, t]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${t}</option>`).join("")}</select>`;
    return `<h3>Board art</h3><div class="art-grid">${Object.entries(BoardArt.SETS).map(([k, a]) => `<button type="button" data-art-pick="${k}" aria-pressed="${Fx.cfg.art === k}" class="${Fx.cfg.art === k ? "on" : ""}"><span class="art-prev" aria-hidden="true">${BoardArt.preview(k)}</span><b>${a.name}</b><small>${a.by}</small></button>`).join("")}</div>
      <p class="hint">Your theme colours and number style show on Classic, Sharp and Pixel. The other sets have their own colours.</p>
      <h3>Animation</h3><div class="sunk opt-grid"><label for="opt-fx">Animation</label>${choice("opt-fx", Fx.cfg.level, Fx.LEVELS)}</div>
      <h3>Sound</h3><div class="sunk"><div class="opt-grid"><label>Sound</label>${sel("sfx", [["on", "On"], ["off", "Off"]])}<label for="opt-pack">Click sound</label><span class="row" style="margin:0">${choice("opt-pack", Sound.cfg.pack, Sound.PACKS)}<button type="button" data-sound="press">Try it</button></span>
        <label for="opt-vol">Volume</label><span><input type="range" id="opt-vol" min="0" max="100" value="${Sound.cfg.volume}"> <output>${Sound.cfg.volume}%</output></span></div>
        <details><summary>Set each sound</summary><p class="hint">Press a name to hear it.</p><div class="opt-grid">${Object.entries(Sound.EVENTS).map(([k, t]) => `<button type="button" data-sound="${k}">${t}</button><span><input type="range" min="0" max="100" value="${Sound.level(k)}" data-each="${k}" aria-label="${t} volume"> <output>${Sound.level(k)}%</output></span>`).join("")}</div></details></div>
      <h3>Keys and mouse</h3><p>Press a key button, then the key you want. Backspace clears it, Escape cancels. Keys act on the square under your mouse, or on the one you moved to. Mouse buttons work on the board. The arrow keys, Enter and F2 always work too.</p>
      ${mouse.open || mouse.smart ? "" : '<p class="hint" role="status">No mouse button opens squares right now. Use a key, or choose a button for "Open square".</p>'}
      ${Object.entries(GROUPS).map(([g, list]) => `<h4>${g}</h4><div class="sunk key-grid">${list.map((a) => `<span>${ACTIONS[a][0]}</span><button type="button" data-key="${a}" aria-label="Key for ${ACTIONS[a][0]}" class="${waiting === a ? "on" : ""}">${waiting === a ? "Press a key…" : label(map[a])}</button>${MOVES.includes(a) ? "<i></i>" : `<select data-mouse="${a}" aria-label="Mouse button for ${ACTIONS[a][0]}"><option value="">No mouse button</option>${Object.entries(BUTTONS).map(([b, t]) => `<option value="${b}" ${mouse[a] === b ? "selected" : ""}>${t}</option>`).join("")}</select>`}`).join("")}</div>`).join("")}
      <button type="button" data-key-reset>Reset keys and mouse</button>
      <h3>Clicking</h3><div class="sunk opt-grid"><span>Left click works</span>${sel("fast", [["on", "When pressing down (faster)"], ["off", "When letting go"]])}</div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.key) { waiting = b.dataset.key; drawPanel(); document.querySelector(`[data-key="${waiting}"]`)?.focus(); }
    else if ("keyReset" in b.dataset) { for (const a of Object.keys(ACTIONS)) map[a] = ACTIONS[a][1]; for (const a of Object.keys(mouse)) delete mouse[a]; Object.assign(mouse, MOUSE); store.set("ms_mouse", JSON.stringify(mouse)); save(); drawPanel(); }
    else if (b.dataset.artPick) { Fx.set("art", b.dataset.artPick); drawPanel(); }
    else if (b.dataset.sound) Sound.test(b.dataset.sound);
    else if (waiting) { waiting = ""; if (tab === "controls") drawPanel(); }
  });
  document.addEventListener("input", (e) => {
    const t = e.target, v = Number(t.value);
    if (t.id === "opt-vol") Sound.cfg.volume = v; else if (t.dataset?.each) Sound.cfg.each[t.dataset.each] = v; else return;
    t.nextElementSibling.textContent = v + "%"; Sound.save();
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset?.mouse) { setMouse(t.dataset.mouse, t.value); drawPanel(); }
    else if (t.id === "opt-fx") Fx.set("level", t.value);
    else if (t.id === "opt-pack") { Sound.cfg.pack = t.value; Sound.save(); Sound.test("press"); }
    else if (t.id === "opt-vol") Sound.test("press"); else if (t.dataset?.each) Sound.test(t.dataset.each);
  });
  return { html, map, label, mouse, pressed, run, BUTTON };
})();
