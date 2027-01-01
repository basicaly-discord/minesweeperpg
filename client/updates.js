"use strict";
// Community updates and the rules page. Both are posts; "rules" ones only show on the rules page.
const Updates = {
  posts: null, latest: 0, tabs: ["updates", "rules"],
  kind: () => (tab === "rules" ? "rules" : "news"),
  blank: (type = Updates.kind()) => ({ id: 0, title: "", type, text: "", pin: false, banner: false }),
  draft: null, writing: false, sending: false,
  seen() { return Number(store.get("ms_updates_seen")) || 0; },
  dot() { document.getElementById("updates-dot").hidden = !(this.latest > this.seen()); navAlerts(); },
  mark() { if (this.latest > this.seen()) store.set("ms_updates_seen", String(this.latest)); this.dot(); },
  load() { send("updates"); },
  receive(m) {
    if (m.t === "updates") { this.posts = m.posts; this.latest = Math.max(0, ...m.posts.filter((p) => p.type !== "rules").map((p) => p.ts)); if (tab === "updates") this.mark(); if (this.tabs.includes(tab)) drawPanel(); }
    else if (m.t === "updates_latest") { this.latest = m.ts; if (m.fresh && tab !== "updates") toast(`New community update: ${Text.bare(m.title)}`); if (this.tabs.includes(tab)) this.load(); }
    else if (m.t === "update_saved") { this.draft = null; this.writing = false; this.sending = false; drawPanel(); }
    this.dot();
  },
  post(p, preview) {
    return `<article class="sunk up-post${p.pin ? " pinned" : ""}"><div class="up-meta">${p.pin ? '<span class="badge-pill">Pinned</span>' : ""}<small>${preview ? "Preview" : `${esc(p.by)}, ${new Date(p.ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${p.edited ? " (edited)" : ""}`}</small></div>
      <h3>${Text.inline(p.title || "Title")}</h3><div class="up-body">${Text.block(p.text, { links: true, game: gameLinks })}</div>
      ${!preview && can(p.type) ? `<div class="row"><button type="button" data-up-edit="${p.id}">Edit</button><button type="button" class="btn-danger" data-up-del="${p.id}">Delete</button></div>` : ""}</article>`;
  },
  list() {
    const on = (this.posts || []).filter((p) => p.type === this.kind());
    return on.map((p) => this.post(p)).join("") || `<p>${this.kind() === "rules" ? "No rules have been written yet." : "No updates yet."}</p>`;
  },
  editor() {
    const d = (this.draft ||= this.blank()), tool = (k, label, title) => `<button type="button" data-up-tool="${k}" title="${title}" aria-label="${title}">${label}</button>`;
    return `<div class="sunk up-editor"><b>${d.id ? "Edit" : d.type === "rules" ? "New rules" : "New update"}</b>
      <div class="row"><input id="up-title" data-emoji maxlength="80" placeholder="Title" aria-label="Title" value="${esc(d.title)}"></div>
      <div class="row up-tools">${tool("**", "<b>B</b>", "Bold")}${tool("*", "<i>I</i>", "Italic")}${tool("__", "<u>U</u>", "Underline")}${tool("~~", "<s>S</s>", "Strikethrough")}${tool("||", "Spoiler", "Spoiler")}${tool("# ", "Heading", "Heading")}${tool("- ", "List", "List")}${tool("> ", "Quote", "Quote")}<button type="button" data-emoji-for="up-text" aria-label="Emojis">${Text.emoji("smiley")} Emoji</button></div>
      <textarea id="up-text" data-emoji maxlength="6000" rows="8" placeholder="Write here. **bold**, *italic*, # heading, - list, :mine:" aria-label="Text">${esc(d.text)}</textarea>
      <div class="row"><label><input type="checkbox" id="up-pin" ${d.pin ? "checked" : ""}> Pin to the top</label>${d.id ? "" : `<label><input type="checkbox" id="up-banner" ${d.banner ? "checked" : ""}> Also show a banner to everyone online</label>`}</div>
      <div id="up-preview">${this.preview()}</div>
      <div class="row"><button type="button" class="btn-go" data-up-send>${d.id ? "Save changes" : "Post"}</button><button type="button" data-up-cancel>Cancel</button></div></div>`;
  },
  preview() { const d = this.draft; return d.title || d.text ? this.post({ ...d }, true) : ""; },
  html() {
    if (!this.posts) return loadingBlock();
    const rules = this.kind() === "rules";
    return `<h2>${rules ? "Rules" : "Community updates"}</h2>${can(this.kind()) ? (this.editing() ? this.editor() : `<div class="row"><button type="button" class="btn-go" data-up-new>${rules ? "Write rules" : "Write an update"}</button></div>`) : ""}
      <div id="up-list">${this.list()}</div>`;
  },
  // a redraw while writing would lose the cursor and undo history, so only the list changes then
  editing() { return this.writing && this.draft?.type === this.kind(); },
  keep() { if (!this.editing() || !document.getElementById("up-text")) return false; document.getElementById("up-list").innerHTML = this.list(); return true; },
  tool(k) {
    const el = document.getElementById("up-text"), a = el.selectionStart, b = el.selectionEnd, s = el.value.slice(a, b);
    if (k.endsWith(" ")) { const from = el.value.lastIndexOf("\n", a - 1) + 1, lines = el.value.slice(from, b).split("\n").map((l) => k + l).join("\n"); Emoji.put(el, lines, from, b); }
    else { Emoji.put(el, k + s + k, a, b); el.setSelectionRange(a + k.length, a + k.length + s.length); }
    el.focus();
  },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"), d = b?.dataset; if (!b) return;
  if ("upNew" in d) { if (Updates.draft?.type !== Updates.kind()) { if (Updates.draft && (Updates.draft.title || Updates.draft.text) && !confirm("Throw your other draft away?")) return; Updates.draft = Updates.blank(); } Updates.writing = true; drawPanel(); document.getElementById("up-title").focus(); }
  else if (d.upTool) Updates.tool(d.upTool);
  else if ("upCancel" in d) { const x = Updates.draft; if ((x.title || x.text) && !confirm("Throw this draft away?")) return; Updates.draft = null; Updates.writing = false; drawPanel(); }
  else if ("upSend" in d) { const x = Updates.draft; if (!x.title.trim() || !x.text.trim()) return toast("Add a title and some text first."); send("admin_save_update", { ...x }); }
  else if (d.upEdit) { const p = Updates.posts.find((x) => x.id === Number(d.upEdit)); if (!p) return; if (Updates.draft && (Updates.draft.title || Updates.draft.text) && !confirm("Throw your current draft away?")) return; Updates.draft = { id: p.id, title: p.title, type: p.type, text: p.text, pin: !!p.pin, banner: false }; Updates.writing = false; $("panel").innerHTML = ""; Updates.writing = true; drawPanel(); scrollTo(0, 0); }
  else if (d.upDel) { const p = Updates.posts.find((x) => x.id === Number(d.upDel)); if (p && confirm(`Delete "${p.title}"?`)) send("admin_delete_update", { id: p.id }); }
});
for (const type of ["input", "change"]) document.addEventListener(type, (e) => {
  const d = Updates.draft, t = e.target; if (!d || !/^up-/.test(t.id || "")) return;
  const k = t.id.slice(3); if (k === "pin" || k === "banner") d[k] = t.checked; else if (["title", "text"].includes(k)) d[k] = t.value;
  document.getElementById("up-preview").innerHTML = Updates.preview();
});
