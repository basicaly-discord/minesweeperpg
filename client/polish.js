"use strict";
// Small quality-of-life and accessibility behaviour, kept apart from the game code.
const Polish = {
  init() {
    const auth = $("authform"), pass = $("pass");
    // show password + caps lock warning
    const show = document.createElement("label");
    show.innerHTML = '<input type="checkbox"> Show password';
    show.firstChild.onchange = (e) => (pass.type = e.target.checked ? "text" : "password");
    const caps = document.createElement("small"); caps.setAttribute("role", "status");
    auth.append(show, caps);
    pass.addEventListener("keyup", (e) => (caps.textContent = e.getModifierState?.("CapsLock") ? "Caps Lock is on" : ""));
    $("name").setAttribute("pattern", "[A-Za-z0-9_ \\-]{2,16}");
    $("name").title = "2 to 16 letters, numbers, spaces, _ or -";
    $("name").setAttribute("autocapitalize", "none"); $("name").spellcheck = false;
    pass.minLength = 6;

    // notices: click to dismiss, no duplicates, at most four
    const box = $("toasts");
    box.addEventListener("click", (e) => { if (!e.target.closest("button")) e.target.closest("#toasts > div")?.remove(); });
    new MutationObserver(() => {
      const all = [...box.children], last = all.at(-1);
      if (last && !last.querySelector("button")) all.slice(0, -1).filter((d) => d.textContent === last.textContent).forEach((d) => d.remove());
      while (box.children.length > 4) box.firstElementChild.remove();
    }).observe(box, { childList: true });

    // network state
    addEventListener("offline", () => toast("You are offline. Moves will not be saved until the connection returns."));
    addEventListener("online", () => toast("Back online."));

    // Escape closes the open window; "?" lists the keys
    addEventListener("keydown", (e) => {
      if (e.target.matches("input,select,textarea")) return;
      if (e.key === "Escape" && !$("modal").hidden) $("modal-close").click();
      if (e.key === "?") toast("Your keys are listed under Profile, Keys, Sound & Effects. In a replay: Space plays, arrows step.");
    });

    // every control gets a name for screen readers and a tooltip
    const tips = { "3BV/s": "3BV solved per second", "Eff.": "3BV divided by clicks", "3BV": "Fewest left clicks that can clear the board" };
    const label = () => {
      document.querySelectorAll("#panel th").forEach((th) => { const t = tips[th.textContent.trim()]; if (t && !th.title) th.title = t; });
      $("pfp-file")?.setAttribute("aria-label", "Choose a profile picture");
      document.querySelectorAll("#panel input[placeholder]:not([aria-label])").forEach((i) => i.setAttribute("aria-label", i.placeholder));
    };
    new MutationObserver(label).observe($("panel"), { childList: true, subtree: true });

    // each cell remembers its column name, used when rows stack on a narrow screen
    const stack = () => document.querySelectorAll("#panel table").forEach((t) => {
      const heads = [...t.querySelectorAll("tr:first-child th")].map((th) => th.textContent.trim());
      if (heads.length < 3) return;
      t.classList.add("stack");
      t.querySelectorAll("tr").forEach((tr) => [...tr.children].forEach((td, i) => { if (td.tagName === "TD" && tr.children.length === heads.length) td.dataset.label = heads[i]; }));
    });
    new MutationObserver(stack).observe($("panel"), { childList: true, subtree: true });

    // the tab title says where you are
    const title = () => { const p = location.pathname.split("/")[1]; document.title = (p && p !== "play" ? p.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) + " · " : "") + "BVForge Minesweeper"; };
    const push = history.pushState.bind(history);
    history.pushState = (...a) => { push(...a); title(); };
    addEventListener("popstate", title); title();

    // a hidden tab does no background work; coming back refreshes what is on screen
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { Recorder.flush(); return; }
      if (ws && ws.readyState === WebSocket.OPEN) { ping(); requestFor(tab); }
      else if (typeof connect === "function" && (!ws || ws.readyState === WebSocket.CLOSED)) connect();
    });

    // reconnect without waiting out the backoff, from anywhere in the app
    const now = document.createElement("button");
    now.type = "button"; now.textContent = "Reconnect now"; now.id = "reconnect-now"; now.hidden = true;
    now.onclick = () => { reconnectAttempts = 0; clearTimeout(reconnectTimer); reconnectTimer = null; connect(); };
    $("conn-state").after(now);
    setInterval(() => (now.hidden = !!ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)), 500);

    // a board in progress is not lost by accident
    addEventListener("beforeunload", (e) => {
      if (game && game.status === "playing" && game.cells?.length) { e.preventDefault(); e.returnValue = ""; }
    });

    // results are spoken by screen readers
    const say = $("toasts").cloneNode(); say.id = "announce"; say.className = "visually-hidden";
    say.setAttribute("aria-live", "assertive"); document.body.appendChild(say);
    Polish.announce = (text) => { say.textContent = ""; setTimeout(() => (say.textContent = text), 50); };

    // back to top on long pages
    const up = document.createElement("button"); up.id = "to-top"; up.type = "button"; up.textContent = "▲ Top"; up.hidden = true;
    up.onclick = () => scrollTo({ top: 0, behavior: "smooth" });
    document.body.appendChild(up);
    addEventListener("scroll", () => (up.hidden = scrollY < 600), { passive: true });
  },
};
