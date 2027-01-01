"use strict";
// Admins: look through a player's inventory and change it. The server checks every change.
const Inventory = {
  data: null, open: new Set(),
  receive(m) { this.data = m; if (tab === "admin") drawPanel(); },
  number(field, label, value, most = 10000000) {
    return `<label>${label}<span class="inv-num"><input type="number" min="0" max="${most}" value="${value}" data-inv-input="${field}" aria-label="${label}"><button type="button" data-inv-set="${field}">Save</button></span></label>`;
  },
  tool(t, equipped) {
    const T = data.economy.tools, pick = (k, label, list, cur) => `<label>${label}<select data-f="${k}">${list.map(([v, n]) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
    const input = (k, label, value, type = "number") => `<label>${label}<input type="${type}" data-f="${k}" value="${esc(value)}" ${type === "number" ? 'min="0" step="any"' : 'maxlength="20"'}></label>`;
    const stones = [["", "None"], ...Object.entries(T.stones).map(([k, s]) => [k, s.name])];
    return `<details class="inv-tool" data-inv-tool="${t.id}" ${this.open.has(t.id) ? "open" : ""}><summary>${ToolArt.svg(t, 26)} <b>${esc(t.name)}</b> ${t.serial ? "#" + t.serial : ""} ${esc(T.rarities[t.rarity])}, ${t.band}${equipped ? ", equipped" : ""}${t.price ? ", on sale" : ""}</summary>
      <div class="inv-grid">${pick("type", "Tool", Object.entries(T.types).map(([k, x]) => [k, x.name]), t.type)}${pick("rarity", "Rarity", T.rarities.map((r, i) => [i, r]), t.rarity)}${pick("finish", "Finish", ["plain", "brass", "blued", "gilded", "prismatic"].map((f) => [f, f[0].toUpperCase() + f.slice(1)]), t.finish)}
      ${input("wear", "Wear (0 to 1)", t.wear)}${input("wins", "Wins on it", t.wins)}${input("stack", "Stacked Emeralds", t.fx.stack || 0)}${input("tag", "Engraving", t.tag, "text")}
      ${[0, 1, 2].map((i) => pick(`stone${i}`, `Stone ${i + 1}`, stones, t.stones[i] || "")).join("")}${pick("bound", "Trading", [["", "Can be traded"], ["1", "Bound"]], t.bound ? "1" : "")}${pick("clear", "Workshop upgrades", [["", "Keep"], ["1", "Remove all"]], "")}</div>
      <div class="row"><button type="button" class="btn-go" data-inv-save="${t.id}">Save tool</button><button type="button" class="btn-danger" data-inv-remove="${t.id}">Remove tool</button></div></details>`;
  },
  html(player) {
    if (!player) return "";
    const d = this.data?.id === player.id ? this.data : null;
    const head = `<b>Inventory of ${esc(player.name)}</b> <button type="button" data-inv-view="${player.id}">${d ? "Refresh" : "View inventory"}</button>`;
    if (!d) return `<div class="sunk">${head}</div>`;
    const T = data.economy.tools;
    return `<div class="sunk">${head}
      <div class="inv-grid">${[["gold", "Gold"], ["iron", "Iron"], ["gems", "Gems"], ["tokens", "Tokens"], ["radar", "Radar Charms"], ["shield", "Shield Charms"]].map(([k, n]) => this.number(k, n, d.money[k])).join("")}
      ${Object.entries(d.stones).map(([k, n]) => this.number(`stone:${k}`, T.stones[k].name, n)).join("")}${d.gear.map((g) => this.number(`gear:${g.id}`, g.name + " level", g.level, 5)).join("")}</div>
      <b>Tools (${d.tools.length})</b>${d.tools.map((t) => this.tool(t, d.equip.includes(t.id))).join("") || "<p>No tools.</p>"}
      <b>Bought cosmetics (${d.owned.length})</b><div class="row">${d.owned.map((o) => `<button type="button" data-inv-unown="${esc(o.key)}" title="Remove">${esc(o.name)} &times;</button>`).join("") || "<small>Nothing bought.</small>"}</div></div>`;
  },
  click(b) {
    const d = b.dataset, edit = (extra) => send("admin_inventory_edit", { targetId: this.data.id, ...extra });
    if (d.invView) send("admin_inventory", { targetId: d.invView });
    else if (d.invSet) edit({ action: "set", field: d.invSet, value: document.querySelector(`[data-inv-input="${d.invSet}"]`).value });
    else if (d.invUnown) confirm("Take this away from the player?") && edit({ action: "unown", key: d.invUnown });
    else if (d.invRemove) confirm("Remove this tool for good?") && edit({ action: "tool", toolId: d.invRemove, remove: true });
    else if (d.invSave) {
      const f = Object.fromEntries([...b.closest("details").querySelectorAll("[data-f]")].map((e) => [e.dataset.f, e.value]));
      edit({ action: "tool", toolId: d.invSave, ...f, stones: [f.stone0, f.stone1, f.stone2].filter(Boolean), bound: !!f.bound, clear: !!f.clear });
    }
  },
};
document.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && Object.keys(b.dataset).some((k) => k.startsWith("inv"))) Inventory.click(b); });
document.addEventListener("toggle", (e) => { const id = e.target.dataset?.invTool; if (id) Inventory.open[e.target.open ? "add" : "delete"](id); }, true);
