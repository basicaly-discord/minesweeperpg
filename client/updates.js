"use strict";
// Community updates: everyone reads, admins write.
const Updates = {
  TYPES: { news: "News", event: "Event", patch: "Game update", rules: "Rules" },
  posts: null, show: "all", latest: 0,
  blank: () => ({ id: 0, title: "", type: "news", text: "", pin: false, banner: false }),
  draft: null, writing: false, sending: false,
  seen() { return Number(store.get("ms_updates_seen")) || 0; },
  dot() { document.getElementById("updates-dot").hidden = !(this.latest > this.seen()); navAlerts(); },
  mark() { if (this.latest > this.seen()) store.set("ms_updates_seen", String(this.latest)); this.dot(); },
  load() { send("updates"); },
  receive(m) {
    if (m.t === "updates") { this.posts = m.posts; this.latest = Math.max(0, ...m.posts.map((p) => p.ts)); if (tab === "updates") { this.mark(); drawPanel(); } }
    else if (m.t === "updates_latest") { this.latest = m.ts; if (m.fresh && tab !== "updates") toast(`New community update: ${Text.bare(m.title)}`); if (tab === "updates") this.load(); }
    else if (m.t === "update_saved") { this.draft = null; this.writing = false; this.sending = false; drawPanel(); }
    this.dot();
  },
  post(p, preview) {
    return `<article class="sunk up-post${p.pin ? " pinned" : ""}"><div class="up-meta"><span class="badge-pill up-${p.type}">${this.TYPES[p.type] || "News"}</span>${p.pin ? '<span class="badge-pill">Pinned</span>' : ""}<small>${preview ? "Preview" : `${esc(p.by)}, ${new Date(p.ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${p.edited ? " (edited)" : ""}`}</small></div>
      <h3>${Text.inline(p.title || "Title")}</h3><div class="up-body">${Text.block(p.text, { links: true, game: gameLinks })}</div>
      ${!preview && me.isAdmin ? `<div class="row"><button type="button" data-up-edit="${p.id}">Edit</button><button type="button" class="btn-danger" data-up-del="${p.id}">Delete</button></div>` : ""}</article>`;
  },
  list() {
    const on = (this.posts || []).filter((p) => this.show === "all" || p.type === this.show);
    return on.map((p) => this.post(p)).join("") || `<p>${this.posts?.length ? "Nothing of this kind yet." : "No updates yet."}</p>`;
  },
  editor() {
    const d = (this.draft ||= this.blank()), tool = (k, label, title) => `<button type="button" data-up-tool="${k}" title="${title}" aria-label="${title}">${label}</button>`;
    return `<div class="sunk up-editor"><b>${d.id ? "Edit update" : "New update"}</b>
      <div class="row"><input id="up-title" data-emoji maxlength="80" placeholder="Title" aria-label="Title" value="${esc(d.title)}"><select id="up-type" aria-label="Kind">${Object.entries(this.TYPES).map(([k, t]) => `<option value="${k}" ${k === d.type ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="row up-tools">${tool("**", "<b>B</b>", "Bold")}${tool("*", "<i>I</i>", "Italic")}${tool("__", "<u>U</u>", "Underline")}${tool("~~", "<s>S</s>", "Strikethrough")}${tool("||", "Spoiler", "Spoiler")}${tool("# ", "Heading", "Heading")}${tool("- ", "List", "List")}${tool("> ", "Quote", "Quote")}<button type="button" data-emoji-for="up-text" aria-label="Emojis">${Text.emoji("smiley")} Emoji</button></div>
      <textarea id="up-text" data-emoji maxlength="3000" rows="8" placeholder="Write here. **bold**, *italic*, # heading, - list, :mine:" aria-label="Text">${esc(d.text)}</textarea>
      <div class="row"><label><input type="checkbox" id="up-pin" ${d.pin ? "checked" : ""}> Pin to the top</label>${d.id ? "" : `<label><input type="checkbox" id="up-banner" ${d.banner ? "checked" : ""}> Also show a banner to everyone online</label>`}</div>
      <div id="up-preview">${this.preview()}</div>
      <div class="row"><button type="button" class="btn-go" data-up-send>${d.id ? "Save changes" : "Post"}</button><button type="button" data-up-cancel>Cancel</button></div></div>`;
  },
  preview() { const d = this.draft; return d.title || d.text ? this.post({ ...d }, true) : ""; },
  html() {
    if (!this.posts) return loadingBlock();
    const pick = (k, t) => `<button type="button" data-up-show="${k}" class="${this.show === k ? "on" : ""}" aria-pressed="${this.show === k}">${t}</button>`;
    return `<h2>Community updates</h2>${me.isAdmin ? (this.writing ? this.editor() : '<div class="row"><button type="button" class="btn-go" data-up-new>Write an update</button></div>') : ""}
      <div class="row">${pick("all", "All")}${Object.entries(this.TYPES).map(([k, t]) => pick(k, t)).join("")}</div><div id="up-list">${this.list()}</div>`;
  },
  // a redraw while writing would lose the cursor and undo history, so only the list changes then
  keep() { if (!this.writing || !document.getElementById("up-text")) return false; document.getElementById("up-list").innerHTML = this.list(); return true; },
  tool(k) {
    const el = document.getElementById("up-text"), a = el.selectionStart, b = el.selectionEnd, s = el.value.slice(a, b);
    if (k.endsWith(" ")) { const from = el.value.lastIndexOf("\n", a - 1) + 1, lines = el.value.slice(from, b).split("\n").map((l) => k + l).join("\n"); Emoji.put(el, lines, from, b); }
    else { Emoji.put(el, k + s + k, a, b); el.setSelectionRange(a + k.length, a + k.length + s.length); }
    el.focus();
  },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"), d = b?.dataset; if (!b) return;
  if ("upNew" in d) { Updates.draft ||= Updates.blank(); Updates.writing = true; drawPanel(); document.getElementById("up-title").focus(); }
  else if (d.upShow) { Updates.show = d.upShow; if (Updates.writing) { Updates.keep(); document.querySelectorAll("[data-up-show]").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); } else drawPanel(); }
  else if (d.upTool) Updates.tool(d.upTool);
  else if ("upCancel" in d) { const x = Updates.draft; if ((x.title || x.text) && !confirm("Throw this draft away?")) return; Updates.draft = null; Updates.writing = false; drawPanel(); }
  else if ("upSend" in d) { const x = Updates.draft; if (!x.title.trim() || !x.text.trim()) return toast("Add a title and some text first."); send("admin_save_update", { ...x }); }
  else if (d.upEdit) { const p = Updates.posts.find((x) => x.id === Number(d.upEdit)); if (!p) return; if (Updates.draft && (Updates.draft.title || Updates.draft.text) && !confirm("Throw your current draft away?")) return; Updates.draft = { id: p.id, title: p.title, type: p.type, text: p.text, pin: !!p.pin, banner: false }; Updates.writing = false; $("panel").innerHTML = ""; Updates.writing = true; drawPanel(); scrollTo(0, 0); }
  else if (d.upDel) { const p = Updates.posts.find((x) => x.id === Number(d.upDel)); if (p && confirm(`Delete "${p.title}"?`)) send("admin_delete_update", { id: p.id }); }
});
for (const type of ["input", "change"]) document.addEventListener(type, (e) => {
  const d = Updates.draft, t = e.target; if (!d || !/^up-/.test(t.id || "")) return;
  const k = t.id.slice(3); if (k === "pin" || k === "banner") d[k] = t.checked; else if (["title", "text", "type"].includes(k)) d[k] = t.value;
  document.getElementById("up-preview").innerHTML = Updates.preview();
});
