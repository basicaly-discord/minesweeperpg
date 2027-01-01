"use strict";
// The emoji picker, and suggestions while typing ":mi". Works on any field marked data-emoji.
const Emoji = (() => {
  const pop = document.createElement("div"); pop.id = "emoji-pop"; pop.hidden = true; document.body.appendChild(pop);
  const tip = document.createElement("div"); tip.id = "emoji-tip"; tip.hidden = true; document.body.appendChild(tip);
  let field = "", opener = null, hits = [], at = 0;
  const target = () => document.getElementById(field);
  const code = (n) => (Object.hasOwn(Text.CHARS, n) ? Text.CHARS[n] : `:${n}:`);
  const cell = (n) => `<button type="button" data-em="${n}" title=":${n}:" aria-label="${n}">${Text.emoji(n)}</button>`;
  function put(el, text, from = el.selectionStart, to = el.selectionEnd) {
    if (el.maxLength > 0 && el.value.length - (to - from) + text.length > el.maxLength) return toast("No room for that.");
    el.setRangeText(text, from, to, "end"); el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function place(box, el) {
    const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left)) + "px";
    box.style.top = Math.max(6, r.top - h - 6 >= 6 ? r.top - h - 6 : Math.min(innerHeight - h - 6, r.bottom + 6)) + "px";
  }
  function fill(q = "") {
    q = q.trim().toLowerCase().replace(/:/g, "");
    const groups = Object.entries(Text.SETS).map(([t, set]) => [t, (Array.isArray(set) ? set : Object.keys(set)).filter((n) => n.includes(q) || Text.find(q) === n)]).filter(([, l]) => l.length);
    pop.querySelector(".em-list").innerHTML = groups.map(([t, l]) => `<b>${t}</b><div class="em-grid">${l.map(cell).join("")}</div>`).join("") || "<p>Nothing found.</p>";
  }
  function open(btn) {
    if (!pop.hidden && opener === btn) return close();
    field = btn.dataset.emojiFor; opener = btn;
    pop.innerHTML = `<input id="emoji-find" placeholder="Find an emoji" aria-label="Find an emoji" autocomplete="off"><div class="em-list"></div>`;
    pop.hidden = false; fill(); place(pop, btn); if (matchMedia("(hover:hover)").matches) pop.querySelector("input").focus();
  }
  function close() { pop.hidden = true; tip.hidden = true; opener = null; }
  function suggest(el) {
    const m = /(?:^|\s|:):?([a-z0-9_+/-]{2,20})$/i.exec(el.value.slice(0, el.selectionStart)), raw = m && el.value.slice(0, el.selectionStart).lastIndexOf(":" + m[1]);
    if (!m || raw < 0 || raw !== el.selectionStart - m[1].length - 1) { tip.hidden = true; return; }
    const q = m[1].toLowerCase(); hits = Text.names.filter((n) => n.startsWith(q)).concat(Text.names.filter((n) => !n.startsWith(q) && n.includes(q))).slice(0, 7); at = 0;
    if (!hits.length) { tip.hidden = true; return; }
    field = el.id; tip.hidden = false; drawTip(); place(tip, el);
  }
  const drawTip = () => { tip.innerHTML = hits.map((n, i) => `<button type="button" data-em-tip="${n}" class="${i === at ? "on" : ""}">${Text.emoji(n)} :${n}:</button>`).join(""); };
  function accept(n) { const el = target(); tip.hidden = true; if (!el) return; const end = el.selectionStart, from = el.value.lastIndexOf(":", end - 1); put(el, code(n) + " ", from, end); el.focus(); }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-emoji-for]"), pick = e.target.closest("[data-em]"), hint = e.target.closest("[data-em-tip]");
    if (btn) { e.preventDefault(); return open(btn); }
    if (pick) { const el = target(); if (el) put(el, code(pick.dataset.em)); return; }
    if (hint) return accept(hint.dataset.emTip);
    const sp = e.target.closest(".spoiler"); if (sp) sp.classList.add("seen");
    if (!pop.contains(e.target)) close();
  });
  document.addEventListener("input", (e) => { if (e.target.id === "emoji-find") fill(e.target.value); else if ("emoji" in (e.target.dataset || {})) suggest(e.target); });
  // capture, so Escape and Enter do not also reach the game or send the message
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (!pop.hidden || !tip.hidden)) { const el = target(); close(); el?.focus(); e.stopPropagation(); return; }
    if (e.key === "Enter" && e.target.id === "emoji-find") { e.preventDefault(); pop.querySelector("[data-em]")?.click(); return; }
    if (e.key === "Enter" && e.target.classList?.contains("spoiler")) e.target.classList.add("seen");
    if (tip.hidden || e.target.id !== field) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length; drawTip(); }
    else if (e.key === "Tab" || e.key === "Enter") accept(hits[at]); else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  addEventListener("resize", close);
  return { put, close };
})();
