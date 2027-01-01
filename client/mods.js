"use strict";
// Moderators: the page where an admin sets one up, and the smaller panel a moderator gets.
const can = (power) => !!me && (!!me.isAdmin || me.mod?.[power] === true);
const isStaff = () => !!me && (!!me.isAdmin || !!me.mod);
const Mods = {
  POWERS: {
    Chat: { delete_msg: "Delete messages", mute: "Mute and unmute", clear_chat: "Clear the whole chat" },
    Players: { kick: "Kick", tempban: "Ban for a time", ban: "Ban for good", unban: "Unban" },
    Posts: { news: "Write updates", rules: "Edit the rules", announce: "Send banners to everyone" },
    Other: { words: "Edit the word filter", puzzles: "Delete players' puzzles", log: "Read the mod log" },
  },
  usual: () => ({ delete_msg: true, mute: true, kick: true, log: true, maxMute: 60, maxBan: 24 }),
  draft: null, // { id, mod } while the boxes for that player are being changed
  // inside the admin panel, for the selected player
  editor(u) {
    const mods = adminData.users.filter((x) => x.isMod);
    const list = `<p>${mods.length ? "Moderators: " + mods.map((x) => `<button type="button" data-mod-pick="${x.id}">${esc(x.name)}</button>`).join(" ") : "No moderators yet. Choose a player above to make one."}</p>`;
    if (!u) return `<div class="sunk"><b>Moderators</b>${list}</div>`;
    if (u.isAdmin) return `<div class="sunk"><b>Moderators</b>${list}<p>${esc(u.name)} is an admin and can already do everything.</p></div>`;
    if (this.draft?.id !== u.id) this.draft = { id: u.id, mod: u.mod ? { ...u.mod } : this.usual() };
    const m = this.draft.mod, box = ([k, t]) => `<label><input type="checkbox" data-mod-power="${k}" ${m[k] ? "checked" : ""}> ${t}</label>`;
    return `<div class="sunk mod-editor"><b>Moderators</b>${list}<h4>${u.mod ? `What ${esc(u.name)} can do` : `Make ${esc(u.name)} a moderator`}</h4>
      <div class="mod-powers">${Object.entries(this.POWERS).map(([g, l]) => `<fieldset><legend>${g}</legend>${Object.entries(l).map(box).join("")}</fieldset>`).join("")}</div>
      <div class="row"><label>Longest mute <input type="number" data-mod-limit="maxMute" min="1" max="10080" value="${m.maxMute}" style="width:75px"> minutes</label><label>Longest timed ban <input type="number" data-mod-limit="maxBan" min="1" max="720" value="${m.maxBan}" style="width:75px"> hours</label></div>
      <div class="row"><button type="button" class="btn-go" data-mod-save>${u.mod ? "Save changes" : "Make moderator"}</button>${u.mod ? '<button type="button" class="btn-danger" data-mod-remove>Remove moderator</button>' : ""}</div>
      <p><small>Moderators cannot act on admins or other moderators, and everything they do is written to the mod log.</small></p></div>`;
  },
  // what a moderator sees instead of the admin panel
  panel() {
    const now = Date.now(), users = adminData.users, shown = users.filter((u) => !adminFilter || u.name.toLowerCase().includes(adminFilter.toLowerCase()));
    const id = $("adm-target")?.value, sel = shown.find((u) => u.id === id) || shown[0], on = (k, html) => (can(k) ? html : ""), m = me.mod;
    const act = (k, t, danger) => `<button data-adm="${k}" ${danger ? 'class="btn-danger"' : ""}>${t}</button>`;
    const rows = [
      on("mute", `<span>Chat</span><div class="row"><input type="number" id="adm-mins" value="10" min="1" max="${m.maxMute}" aria-label="Mute minutes" style="width:65px"> minutes, up to ${m.maxMute} ${act("mute", "Mute")}${act("unmute", "Unmute")}</div>`),
      ["tempban", "ban", "unban", "kick"].some(can) ? `<span>Access</span><div class="row">${can("tempban") || can("ban") ? '<input id="adm-reason" placeholder="Reason" aria-label="Ban reason" style="width:160px">' : ""}${on("tempban", `<input type="number" id="adm-hrs" value="${Math.min(24, m.maxBan)}" min="1" max="${m.maxBan}" aria-label="Ban hours" style="width:65px"> hours, up to ${m.maxBan} ${act("tempban", "Ban for a time")}`)}${on("ban", act("ban", "Ban for good", true))}${on("unban", act("unban", "Unban"))}${on("kick", act("kick", "Kick"))}</div>` : "",
    ].join("");
    const until = (t) => (t - now > 50 * 365 * 86400000 ? "for good" : `until ${new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`);
    return `<h3>Mod Panel</h3>
      ${rows ? `<div class="sunk"><b>Player</b><div class="row" style="margin-top:6px"><input id="adm-filter" value="${esc(adminFilter)}" placeholder="Filter name" aria-label="Filter name" style="width:160px"><select id="adm-target" aria-label="Player">${shown.map((u) => `<option value="${u.id}" ${u.id === sel?.id ? "selected" : ""}>${esc(u.name)}${u.online ? " (online)" : ""}${u.bannedUntil > now ? " [BANNED]" : ""}</option>`).join("") || '<option value="">No matching players</option>'}</select></div>
        ${sel ? `<p>${esc(sel.name)}, level ${sel.level}${sel.isAdmin ? ", admin" : sel.isMod ? ", moderator" : ""}. ${sel.bannedUntil > now ? `Banned ${until(sel.bannedUntil)}${sel.banReason ? `: ${esc(sel.banReason)}` : ""}. ` : ""}${sel.mutedUntil > now ? `Muted ${until(sel.mutedUntil)}.` : ""}</p>` : ""}<div class="adm-rows">${rows}</div></div>` : ""}
      ${can("delete_msg") || can("clear_chat") ? `<div class="sunk"><b>Chat</b>${on("delete_msg", "<p>Use the red cross next to a message to delete it.</p>")}${on("clear_chat", '<div class="row"><button id="adm-clear-chat" class="btn-warn">Clear Global Chat</button></div>')}</div>` : ""}
      ${on("announce", '<div class="sunk"><b>Banner</b><div class="row" style="margin-top:6px"><input id="adm-ann" maxlength="240" placeholder="Shown to everyone online" aria-label="Banner text" style="flex:1"><button id="adm-ann-btn" class="btn-royal">Broadcast</button></div></div>')}
      ${can("news") || can("rules") ? `<div class="sunk"><b>Posts</b><div class="row" style="margin-top:6px">${on("news", '<button data-tab="updates">Updates</button>')}${on("rules", '<button data-tab="rules">Rules</button>')}</div></div>` : ""}
      ${on("words", `<div class="sunk"><b>Word filter</b><p><small>One per line. A star at the end also catches longer words.</small></p><textarea id="adm-words" rows="4" aria-label="Blocked words">${esc((adminData.blockedWords || []).join("\n"))}</textarea><div class="row"><button id="adm-words-save" class="btn-go">Save filter</button></div></div>`)}
      ${on("log", `<h4>Mod log</h4>${this.log()}`)}`;
  },
  log: () => table(["Time", "By", "Action", "Target", "Detail"], (adminData.modLog || []).map((l) => `<tr><td>${new Date(l.ts).toLocaleString()}</td><td>${esc(l.admin)}</td><td><b>${esc(l.action)}</b></td><td>${esc(l.target)}</td><td>${esc(l.detail)}</td></tr>`).join("")),
};
document.addEventListener("change", (e) => {
  const d = e.target.dataset, m = Mods.draft?.mod; if (!d || !m) return;
  if (d.modPower) m[d.modPower] = e.target.checked; else if (d.modLimit) m[d.modLimit] = Number(e.target.value);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"), d = b?.dataset; if (!b) return;
  if (d.modPick) { adminFilter = ""; drawPanel(); $("adm-target").value = d.modPick; drawPanel(); document.querySelector(".mod-editor")?.scrollIntoView({ block: "nearest" }); }
  else if ("modSave" in d && Mods.draft) { send("admin_set_mod", { targetId: Mods.draft.id, mod: Mods.draft.mod }); Mods.draft = null; }
  else if ("modRemove" in d && Mods.draft && confirm("Take away this player's moderator role?")) { send("admin_set_mod", { targetId: Mods.draft.id, mod: null }); Mods.draft = null; }
});
