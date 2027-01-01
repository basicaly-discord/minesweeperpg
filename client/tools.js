"use strict";
// Tools, the market, trades and the forge. The server decides everything; this only draws and asks.
const ToolArt = (() => {
  // h = handle, d = handle shadow, m = metal, l = light metal, k = dark metal, g = glass or accent
  const ART = {
    trowel: "............... ..........dhh.. .........dhhh.. ........dhhhd.. .......kkhhd... .......kkkd.... .....mmkk...... ...lmmmmk...... ..lmmmmmk...... ..lmmmmmk...... .lmmmmmk....... .lmmmmk........ .lmmkk......... .kkk........... ...............",
    brush: "............... ...........hh.. ..........hhhd. .........hhhd.. ........hhhd... .......hhhd.... ......kkhd..... .....kmlk...... ....kmmlk...... ...ggkmk....... ..gggggk....... ..ggggg........ .gggggg........ .ggggg......... ...............",
    shovel: "............... ..........hhhh. ..........h..hd ..........hh.hd .........hhhhhd ........hhd.... .......hhd..... ......hhd...... ...kkhhd....... ..kmmkd........ .kmmmmk........ .kmmmlk........ .kmmlk......... ..kkk.......... ...............",
    detector: "............... ...........hhh. ..........hh.h. .........khhhd. ........kmkd... .......kmk..... ......kmk...... .....kmk....... ....kmk........ ..kkkkkk....... .kmmmmmmk...... kmllggllmk..... kmllggllmk..... .kmmmmmmk...... ..kkkkkk.......",
    probe: "............... ...........dhh. ..........dhhh. .........dhhhd. ........dhhhd.. ........khhd... .......kmkd.... ......kmk...... .....kmk....... ....klk........ ...klk......... ..klk.......... .klk........... .kk............ ...............",
    wrench: "..........kk... .........kmlk.. ........kmmk... ........kmmk..k ........kmmmkmk ........klmmmmk .......khkmmmk. ......khhdkkk.. .....khhdk..... ....khhdk...... ..kkhhdk....... .kmmmhk........ kml..mk........ kmm..mk........ .kmmmk.........",
    pliers: "..kk.....kk.... .kmmk...kmmk... .kmmk...kmmk... .kmlmk.kmlmk... ..kmlmkmlmk.... ...kmmmmmk..... ....kmgmk...... ...kmmmmmk..... ..hhdk.khhd.... ..hhd...hhd.... .hhd.....hhd... .hhd.....hhd... .hhd.....hhd... .hhd.....hhd... ..hd.....hd....",
  };
  const METAL = { plain: ["#8d949c", "#c9ced4", "#4b5157"], brass: ["#c79a3a", "#efd07f", "#7a5a17"], blued: ["#3f5f94", "#86a7d9", "#1f3152"], gilded: ["#eeb818", "#fff0a0", "#946800"], prismatic: ["#e0559b", "#6fe0e8", "#5b3fb0"] };
  const GRIP = [["#8a5a33", "#5d3a1e"], ["#4d7f45", "#2f552a"], ["#2f6cb3", "#1c4679"], ["#7d44a8", "#512a70"], ["#c0392b", "#7d2018"], ["#2b2b2b", "#111111"]];
  const ACCENT = { brush: "#d9c18f", detector: "#57c46a", pliers: "#2b2f33" };
  function svg(t, size = 60) {
    // the wrench has its own red and black, whatever its finish
    const own = t.type === "wrench", [m, l, k] = own ? ["#d11a2a", "#ff5a63", "#0b0203"] : METAL[t.finish], [h, d] = own ? ["#26262b", "#000000"] : GRIP[t.rarity], colour = { m, l, k, h, d, g: ACCENT[t.type] || m };
    // wear shows as rust and chips, always in the same places for the same tool
    let seed = 7; for (const c of t.id) seed = (seed * 31 + c.charCodeAt(0)) % 2147483647;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const rows = ART[t.type].split(" "); let out = "";
    rows.forEach((row, y) => [...row].forEach((c, x) => {
      if (c === ".") return;
      const r = rand(); let fill = colour[c];
      if ("mlk".includes(c) && r < t.wear * 0.55) fill = r < t.wear * 0.25 ? "#7a3f1d" : "#a2623a";
      else if ("hd".includes(c) && r < t.wear * 0.3) fill = "#3c2c20";
      out += `<path fill="${fill}" d="M${x} ${y}h1v1h-1z"/>`;
    }));
    return `<svg viewBox="0 0 15 15" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
  }
  const STONE = { ruby: "#d6293e", sapphire: "#2f62d9", topaz: "#e8a21c", amethyst: "#9a4fd0", emerald: "#1fa35c" };
  const stone = (s, size = 14) => `<svg viewBox="0 0 9 8" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="${STONE[s]}" d="M2 0h5v1h1v1h1v1H8v1H7v1H6v1H5v1H4V6H3V5H2V4H1V3H0V2h1V1h1z"/><path fill="#fff" opacity=".55" d="M2 1h2v1H2zM1 2h1v1H1z"/></svg>`;
  return { svg, stone };
})();

const Tools = {
  data: null, market: null, partner: null, open: "", fusing: new Set(), sort: "new", sortOwn: "rarity", filter: { rarity: "all", type: "all" }, give: new Set(), get: new Set(), fresh: null, said: null, gold: 0, goldSide: "give",
  info: () => data.economy.tools,
  tabs: ["tools", "market", "trades", "forge"],
  load(t) { send("tools"); if (t === "market") send("market"); },
  redraw() { if (this.tabs.includes(tab)) drawPanel(); },
  receive(m) {
    if (m.t === "tools") { this.data = m; for (const set of [this.fusing, this.give]) for (const id of set) if (!m.tools.some((t) => t.id === id)) set.delete(id); }
    else if (m.t === "market") this.market = m;
    else if (m.t === "trade_view") { this.partner = m; this.get.clear(); }
    else if (m.t === "tool_new") this.fresh = m.tool;
    else if (m.t === "tool_say") this.said = m;
    this.redraw();
    if (this.dialog?.open) this.inspect(this.open);
  },
  rarity(t) { return `<span class="rar r${t.rarity}">${this.info().rarities[t.rarity]}</span>`; },
  serial: (t) => (t.serial ? `#${String(t.serial).padStart(4, "0")}` : "No serial"),
  effect(t) { return `+${t.power}${this.info().types[t.type].text}`; },
  // the upgrades a tool has
  marks(t) {
    const f = t.fx || {};
    return [f.locked && "Locked", f.temper && `Tempered ${f.temper}`, f.reinforce && `Reinforced ${f.reinforce}`, f.drilled && "Drilled", f.stack && `${f.stack} Emerald${f.stack > 1 ? "s" : ""} stacked`, t.mastery && `Mastery +${t.mastery}%`].filter(Boolean).join(", ");
  },
  workshop(t) {
    const d = this.data, i = this.info();
    const price = (w) => (w.stone ? `${ToolArt.stone(w.stone)} 1 ${i.stones[w.stone].name} (you have ${d.stones[w.stone] || 0})` : w.cost ? costText(w.cost) : w.id === "lock" ? "free" : "");
    return `<h3>Workshop</h3>${this.said?.id === t.id ? `<div class="sunk tl-said" role="status">${esc(this.said.text)}</div>` : ""}<p><small>Mastery is automatic: 100, 500 and 1000 wins with a tool make it 3, 6 and 10% stronger. Three equipped tools of the same rarity get +10%.</small></p>
      <div class="tl-work">${(t.work || []).map((w) => `<div class="card"><b>${w.name}</b><small>${esc(w.text)}</small>${w.why ? `<small><b>${esc(w.why)}</b></small>` : `<small>Cost: ${price(w)}</small>`}${w.id === "transfer" && !w.why ? `<select id="tl-donor" aria-label="Spare tool">${w.donors.map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join("")}</select>` : ""}<button type="button" data-tl="work" data-id="${t.id}" data-what="${w.id}" ${w.why ? "disabled" : ""}>${w.name}</button></div>`).join("")}</div>`;
  },
  wait(t) { const h = Math.ceil((t.freeAt - Date.now()) / 3600000); return h > 0 ? `Tradable in ${h}h` : ""; },
  state(t) { return t.price ? `On sale: ${t.price} gold` : t.bound ? "Bound to you" : this.wait(t) || "Tradable"; },
  bar: (t) => `<div class="wearbar" title="Wear ${t.wear.toFixed(4)}"><i style="left:${(t.wear * 100).toFixed(1)}%"></i></div>`,
  sockets(t) { return t.sockets ? `<span class="tl-sockets">${Array.from({ length: t.sockets }, (_, i) => (t.stones[i] ? ToolArt.stone(t.stones[i]) : '<i class="tl-hole"></i>')).join("")}</span>` : ""; },
  card(t, buttons, extra = "") {
    return `<div class="card tl-card r${t.rarity}"><button type="button" class="tl-pic" data-tl-look="${t.id}" aria-label="Inspect ${esc(t.name)}">${ToolArt.svg(t)}</button>
      <div class="tl-body"><b>${t.tag ? `"${esc(t.tag)}"` : esc(t.name)}</b> <small>${this.serial(t)}</small><br>${this.rarity(t)} <small>${t.band}</small> ${this.sockets(t)}${this.bar(t)}<small>${esc(this.effect(t))}</small>${this.marks(t) ? `<br><small>${esc(this.marks(t))}</small>` : ""}${extra}</div>
      <div class="tl-buttons">${buttons}</div></div>`;
  },
  find(id) { return this.data?.tools.find((t) => t.id === id) || this.market?.rows.find((t) => t.id === id) || this.partner?.tools.find((t) => t.id === id) || this.data?.offers.flatMap((o) => [...o.give, ...o.get]).find((t) => t.id === id) || (viewed?.tools || []).find((t) => t.id === id) || (this.fresh?.id === id ? this.fresh : null); },
  sorted(list, how) {
    const by = { new: (a, b) => b.listedAt - a.listedAt, cheap: (a, b) => a.price - b.price, deal: (a, b) => a.price / a.estimate - b.price / b.estimate, rarity: (a, b) => b.rarity - a.rarity || a.wear - b.wear, wear: (a, b) => a.wear - b.wear, serial: (a, b) => (a.serial || 1e9) - (b.serial || 1e9), value: (a, b) => b.estimate - a.estimate };
    return [...list].sort(by[how]);
  },
  select(id, cur, list) { return `<select id="${id}">${list.map(([v, t]) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${t}</option>`).join("")}</select>`; },
  bonusText(b) {
    const names = { gold: "% gold", xp: "% XP", iron: "% chance of iron", gems: "% chance of a gem", luck: "% find luck", care: "% slower wear" };
    return Object.entries(names).filter(([k]) => b[k]).map(([k, n]) => `+${b[k]}${n}`).join(", ") || "none";
  },
  html(t) {
    if (!this.data || (t === "market" && !this.market)) return loadingBlock();
    return { tools: () => this.bag(), market: () => this.shop(), trades: () => this.trades(), forge: () => this.forge() }[t]();
  },
  stoneText(k) { const s = this.info().stones[k]; return `+${s.value}${{ gold: "% gold", xp: "% XP", iron: "% chance of iron", gems: "% chance of a gem", luck: "% find luck" }[s.stat]}`; },
  bag() {
    const d = this.data, on = (t) => d.equip.includes(t.id), worth = d.tools.filter((t) => !t.bound).reduce((a, t) => a + t.estimate, 0);
    const list = this.sorted(d.tools, this.sortOwn).sort((a, b) => on(b) - on(a));
    return `<h3>Tools</h3><p>Carry up to ${this.info().slots}, one of each kind. They add to what you earn from paid wins and never change the board, so records stay fair. Tools wear down as you win with them; iron repairs them.</p>
      <div class="sunk"><b>Active bonus:</b> ${this.bonusText(d.bonus)}${d.matched ? " (matched set, +10%)" : ""}</div>
      <h3>Gemstones</h3><p>Each stone comes from one part of the game. Set them into Rare or better tools: Rare and Epic hold 1, Legendary holds 2.</p>
      <div class="tl-stones">${Object.entries(this.info().sources).map(([k, [from, how]]) => `<div class="card">${ToolArt.stone(k, 26)}<div><b>${this.info().stones[k].name}</b> x${d.stones[k] || 0}<br><small>${from}: ${esc(how)}<br>In a tool: ${this.stoneText(k)}</small></div></div>`).join("")}</div>
      <h3>Your tools</h3><div class="row"><span>${d.tools.length} tools, worth about ${worth} gold</span><label>Sort ${this.select("tl-sort-own", this.sortOwn, [["rarity", "Rarity"], ["value", "Value"], ["wear", "Condition"], ["serial", "Lowest serial"]])}</label></div>
      <div class="tl-grid">${list.map((t) => this.card(t, `<button type="button" data-tl="equip" data-id="${t.id}" class="${on(t) ? "" : "btn-go"}">${on(t) ? "Put away" : "Equip"}</button><button type="button" data-tl-look="${t.id}">Inspect</button>`, `<br><small>${on(t) ? "<b>Equipped</b>" : esc(this.state(t))} · about ${t.estimate} gold</small>`)).join("")}</div>`;
  },
  shop() {
    const m = this.market, f = this.filter, types = this.info().types;
    const rows = this.sorted(m.rows.filter((t) => (f.rarity === "all" || t.rarity === Number(f.rarity)) && (f.type === "all" || t.type === f.type)), this.sort);
    const deal = (t) => { const p = Math.round((t.price / t.estimate - 1) * 100); return p === 0 ? "at estimate" : `${Math.abs(p)}% ${p < 0 ? "under" : "over"} estimate`; };
    return `<h3>Market</h3><p>Buy from other players with gold. The seller pays a ${m.fee}% fee, and a bought tool cannot be resold for 12 hours. To sell one of yours, inspect it in Tools.</p>${m.block ? `<div class="sunk">${esc(m.block)}</div>` : ""}
      <div class="row"><label>Rarity ${this.select("tl-rarity", f.rarity, [["all", "All"], ...this.info().rarities.map((r, i) => [i, r])])}</label><label>Tool ${this.select("tl-type", f.type, [["all", "All"], ...Object.entries(types).map(([k, t]) => [k, t.name])])}</label>
        <label>Sort ${this.select("tl-sort", this.sort, [["new", "Newest"], ["cheap", "Cheapest"], ["deal", "Best deal"], ["rarity", "Rarity"], ["wear", "Condition"], ["serial", "Lowest serial"]])}</label></div>
      ${rows.length ? `<div class="tl-grid">${rows.map((t) => this.card(t, t.owner === me.id ? `<button type="button" data-tl="cancel" data-id="${t.id}">Take down</button>` : `<button type="button" data-tl="buy" data-id="${t.id}" class="btn-go" ${me.gold < t.price ? "disabled" : ""}>Buy</button>`, `<br>${amount("gold", t.price)} <small>${deal(t)}</small><br><small>Sold by ${esc(t.ownerName)}</small>`)).join("")}</div>` : '<div class="sunk">Nothing for sale here right now.</div>'}
      <h3>Recent sales</h3>${m.sales.length ? table(["Tool", "Rarity", "Condition", "Price", "When"], m.sales.map((s) => `<tr><td>${esc(s.name)} ${this.serial(s)}</td><td>${this.rarity(s)}</td><td>${s.band}</td><td>${s.price} gold</td><td>${new Date(s.at).toLocaleString()}</td></tr>`).join("")) : '<div class="sunk">No sales yet.</div>'}
      <small>${m.volume} gold traded in total.</small>`;
  },
  trades() {
    const d = this.data, p = this.partner, free = d.tools.filter((t) => !t.bound && !t.price && t.freeAt < Date.now() && !d.equip.includes(t.id));
    const pick = (list, set, side) => (list.length ? `<div class="tl-picks">${this.sorted(list, "value").map((t) => `<button type="button" class="tl-mini r${t.rarity} ${set.has(t.id) ? "on" : ""}" aria-pressed="${set.has(t.id)}" data-tl-pick="${side}" data-id="${t.id}" title="${esc(this.effect(t))}">${ToolArt.svg(t, 30)}<span>${esc(t.name)} ${this.serial(t)}<br>${t.band}, about ${t.estimate}g</span></button>`).join("")}</div>` : '<small>No tools that can be traded right now.</small>');
    const names = (list, gold) => [...list.map((t) => `<button type="button" data-tl-look="${t.id}">${esc(t.name)} ${this.serial(t)}, ${this.info().rarities[t.rarity]}</button>`), ...(gold ? [amount("gold", gold)] : [])].join(" ") || "nothing";
    return `<h3>Trades</h3><p>Offer tools and gold straight to another player. Nothing moves until they accept, and offers run out after 3 days.</p>${d.block ? `<div class="sunk">${esc(d.block)}</div>` : ""}
      ${d.offers.length ? d.offers.map((o) => { const sent = o.from.id === me.id; return `<div class="sunk"><b>${sent ? `You to ${esc(o.to.name)}` : `${esc(o.from.name)} to you`}</b><br>${sent ? "You give" : "You get"}: ${names(o.give, o.goldGive)}<br>${sent ? "You get" : "You give"}: ${names(o.get, o.goldGet)}${o.missing ? "<br>Some tools in this offer no longer exist." : ""}
        <div class="row" style="margin:6px 0 0">${sent ? "" : `<button type="button" class="btn-go" data-tl="accept" data-id="${o.id}">Accept</button>`}<button type="button" data-tl="decline" data-id="${o.id}">${sent ? "Withdraw" : "Decline"}</button></div></div>`; }).join("") : "<p>No open offers.</p>"}
      <h3>New offer</h3><form class="row" id="tl-find"><input id="tl-name" maxlength="40" placeholder="Player name" value="${esc(p?.name || "")}" list="tl-friends"><datalist id="tl-friends">${(data.friends || []).map((f) => `<option value="${esc(f.name)}">`).join("")}</datalist><button class="btn-go">Look up</button></form>
      ${!p ? "" : p.block ? `<div class="sunk">${esc(p.block)}</div>` : `<div class="tl-two"><div><b>You give</b>${pick(free, this.give, "give")}</div><div><b>${esc(p.name)} gives</b>${pick(p.tools, this.get, "get")}</div></div>
        <div class="row"><label>Gold <input type="number" id="tl-gold" min="0" value="${this.gold}"></label>${this.select("tl-gold-side", this.goldSide, [["give", "from you"], ["get", `from ${esc(p.name)}`]])}<button type="button" class="btn-go" data-tl="offer">Send offer</button></div>`}`;
  },
  forge() {
    const d = this.data, i = this.info(), same = d.tools.filter((t) => !t.price && !d.equip.includes(t.id) && t.rarity < 4), first = d.tools.find((t) => this.fusing.has(t.id)), can = first ? same.filter((t) => t.rarity === first.rarity) : same;
    const f = this.fresh;
    return `<h3>Forge</h3>${f ? `<div class="sunk"><b>You made:</b><div class="tl-grid">${this.card(f, `<button type="button" data-tl-look="${f.id}">Inspect</button>`)}</div></div>` : ""}
      <div class="cards"><div class="card"><b>Forge a tool</b><p>A random kind, rarity and condition. ${i.odds.map((o, n) => `${i.rarities[n]} ${o}%`).join(", ")}.</p><button type="button" class="btn-go" data-tl="forge" data-id="forge">Forge for ${costText(i.cost.forge)}</button></div>
        <div class="card"><b>Fine forge</b><p>Always Rare or better: Rare 70%, Epic 26.7%, Legendary 3.3%.</p><button type="button" class="btn-go" data-tl="forge" data-id="forgeRare">Forge for ${costText(i.cost.forgeRare)}</button></div>
      </div>
      <h3>Fuse</h3><p>Five tools of one rarity become one of the next rarity up. The new tool is one of the kinds you put in, with their average wear. The five are destroyed, and so are any stones in them.</p>
      ${can.length ? `<div class="tl-picks">${this.sorted(can, "rarity").map((t) => `<button type="button" class="tl-mini r${t.rarity} ${this.fusing.has(t.id) ? "on" : ""}" aria-pressed="${this.fusing.has(t.id)}" data-tl-pick="fuse" data-id="${t.id}">${ToolArt.svg(t, 30)}<span>${esc(t.name)} ${this.serial(t)}<br>${i.rarities[t.rarity]}, ${t.band}</span></button>`).join("")}</div>` : '<div class="sunk">You have no spare tools to fuse.</div>'}
      <div class="row"><span>${this.fusing.size} of 5 picked</span><button type="button" class="btn-go" data-tl="fuse" ${this.fusing.size === 5 ? "" : "disabled"}>Fuse</button></div>
      <h3>Where tools come from</h3><p>Paid wins can turn up a tool: Beginner ${i.drop.beginner}%, Intermediate ${i.drop.intermediate}%, Expert ${i.drop.expert}%, No Guess ${i.drop.ng_beginner}, ${i.drop.ng_intermediate} and ${i.drop.ng_expert}%, the daily board ${i.drop.daily}%, weekly event boards ${i.drop.event}%. Everything here uses in-game currency only.</p>`;
  },
  inspect(id) {
    const t = this.find(id); if (!t) { this.dialog?.close(); return; }
    this.open = id;
    if (!this.dialog) { this.dialog = document.createElement("dialog"); this.dialog.className = "zini-dialog tl-dialog"; document.body.appendChild(this.dialog); }
    const own = t.owner === me?.id && this.data?.tools.some((x) => x.id === id), on = this.data?.equip.includes(id), stones = this.data?.stones || {}, i = this.info(), worn = t.wear - t.best >= 0.001;
    const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
    this.dialog.innerHTML = `<div class="row" style="justify-content:space-between"><b>${esc(t.name)} ${this.serial(t)}</b><button type="button" data-tl="close">Close</button></div>
      <div class="tl-inspect"><div class="tl-big r${t.rarity}">${ToolArt.svg(t, 150)}${t.tag ? `<div>"${esc(t.tag)}"</div>` : ""}</div><div>${this.bar(t)}<table>
        ${row("Rarity", this.rarity(t))}${row("Serial", t.serial ? `${this.serial(t)} of ${t.made} made` : "None, starter tool")}${row("Condition", `${t.band} (wear ${t.wear.toFixed(4)}, best ${t.best.toFixed(4)})`)}
        ${row("Effect", esc(this.effect(t)))}${row("Stones", t.sockets ? t.stones.map((s) => `${ToolArt.stone(s)} ${i.stones[s].name}`).join(", ") || `Empty, ${t.sockets} socket(s)` : "No sockets")}${row("Wins with it", t.wins)}${this.marks(t) ? row("Workshop", esc(this.marks(t))) : ""}
        ${row("Trading", esc(own ? this.state(t) : t.price ? `On sale: ${t.price} gold` : t.bound ? "Bound to its owner" : this.wait(t) || "Tradable"))}${row("Estimated price", t.bound ? "Cannot be sold" : `${t.estimate} gold <small>(${t.sales ? `from ${t.sales} recent sale(s)` : "no sales yet, based on rarity, condition, finish and serial"})</small>`)}</table></div></div>
      ${!own ? "" : `<div class="row">${t.price ? `<button type="button" data-tl="cancel" data-id="${id}">Take off the market</button>` : `<button type="button" class="btn-go" data-tl="equip" data-id="${id}">${on ? "Put away" : "Equip"}</button>${worn ? `<button type="button" data-tl="repair" data-id="${id}">Repair for ${costText({ iron: t.repair })}</button>` : ""}<button type="button" class="btn-danger" data-tl="scrap" data-id="${id}" ${on ? "disabled" : ""}>Scrap for ${t.serial ? t.scrap : 0} iron</button>`}</div>
        ${t.price || t.sockets === 0 ? "" : `<div class="row">${t.stones.length < t.sockets ? Object.keys(i.stones).filter((s) => stones[s] > 0).map((s) => `<button type="button" data-tl="socket" data-id="${id}" data-stone="${s}">${ToolArt.stone(s)} Set ${i.stones[s].name}</button>`).join("") || "<small>You have no stones yet. The Tools page shows where each one comes from.</small>" : ""}${t.stones.map((s, n) => `<button type="button" data-tl="pry" data-id="${id}" data-at="${n}">Break out ${i.stones[s].name}</button>`).join("")}</div>`}
        ${t.price ? "" : `<div class="row"><input id="tl-tag" maxlength="20" placeholder="Engraving" aria-label="Engraving" value="${esc(t.tag)}"><button type="button" data-tl="name" data-id="${id}">Engrave for ${costText(i.cost.name)}</button></div>`}
        ${t.price || t.bound || on || t.freeAt > Date.now() || this.data.block ? `<small>${esc(this.data.block || (on ? "Put it away to sell it." : ""))}</small>` : `<div class="row"><label>Price <input type="number" id="tl-price" min="${t.range[0]}" max="${t.range[1]}" value="${t.estimate}"></label> gold <button type="button" class="btn-go" data-tl="sell" data-id="${id}">Put on the market</button><small>${t.range[0]} to ${t.range[1]}. You keep 95%.</small></div>`}`}
      ${own && !t.price ? this.workshop(t) : ""}
      <b>History</b><ul class="rr-guesses">${[...t.log].reverse().map((l) => `<li>${new Date(l.at).toLocaleDateString()}: ${esc(l.how)}, ${esc(l.who)}</li>`).join("")}</ul>`;
    decorate(this.dialog);
    if (!this.dialog.open) this.dialog.showModal();
  },
  act(d) {
    const id = d.id, t = this.find(id);
    const go = {
      close: () => this.dialog.close(),
      equip: () => send("tool_equip", { id }), repair: () => send("tool_repair", { id }), cancel: () => send("market_cancel", { id }),
      scrap: () => confirm(`Scrap ${t.name} ${this.serial(t)}? This cannot be undone.`) && send("tool_scrap", { id }),
      socket: () => send("tool_socket", { id, stone: d.stone }),
      pry: () => confirm("The stone breaks when it comes out. Go on?") && send("tool_pry", { id, at: Number(d.at) }),
      name: () => send("tool_name", { id, tag: $("tl-tag").value }), sell: () => send("market_sell", { id, price: Number($("tl-price").value) }),
      buy: () => confirm(`Buy ${t.name} ${this.serial(t)} (${this.info().rarities[t.rarity]}, ${t.band}) for ${t.price} gold?`) && send("market_buy", { id, price: t.price }),
      forge: () => send("tool_forge", { kind: id }),
      work: () => {
        const what = d.what, donor = what === "transfer" ? $("tl-donor").value : undefined;
        if (what !== "transfer" || confirm("The spare tool is destroyed. Go on?")) send("tool_work", { id, what, donor });
      },
      fuse: () => { if (confirm("Destroy these five tools to make one better one?")) { send("tool_fuse", { ids: [...this.fusing] }); this.fusing.clear(); } },
      accept: () => confirm("Accept this trade?") && send("trade_answer", { id, yes: true }), decline: () => send("trade_answer", { id, yes: false }),
      offer: () => { send("trade_offer", { to: this.partner.id, give: [...this.give], get: [...this.get], goldGive: this.goldSide === "give" ? this.gold : 0, goldGet: this.goldSide === "get" ? this.gold : 0 }); this.give.clear(); this.get.clear(); this.gold = 0; },
    }[d.tl];
    go?.();
  },
  pick(side, id) {
    const set = { fuse: this.fusing, give: this.give, get: this.get }[side];
    if (set.has(id)) set.delete(id); else if (set.size < (side === "fuse" ? 5 : 10)) set.add(id);
    drawPanel();
  },
  // lines for the results panel after a win
  results(p) {
    const f = p.found || {}, b = p.toolBonus || {}, got = Object.entries(b).filter(([, v]) => v).map(([k, v]) => amount(k, "+" + v));
    if (f.tool) this.fresh = f.tool;
    return `${got.length ? `<div class="rr-sub">Of that, from your tools: ${got.join(" ")}</div>` : ""}${f.tool ? `<div class="tl-found r${f.tool.rarity}">${ToolArt.svg(f.tool, 44)}<div><b>Tool found!</b><br>${esc(f.tool.name)} ${this.serial(f.tool)}<br>${this.rarity(f.tool)} ${f.tool.band}</div><button type="button" data-tl-look="${f.tool.id}">Inspect</button></div>` : ""}${(f.stones || []).map((k) => `<div class="tl-found">${ToolArt.stone(k, 24)}<b>${this.info().stones[k].name} found!</b></div>`).join("")}`;
  },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.tlLook) Tools.inspect(d.tlLook); else if (d.tlPick) Tools.pick(d.tlPick, d.id); else if (d.tl) Tools.act(d);
});
document.addEventListener("change", (e) => {
  const v = e.target.value, set = { "tl-sort": () => (Tools.sort = v), "tl-sort-own": () => (Tools.sortOwn = v), "tl-rarity": () => (Tools.filter.rarity = v), "tl-type": () => (Tools.filter.type = v), "tl-gold": () => (Tools.gold = Math.max(0, Math.floor(v) || 0)), "tl-gold-side": () => (Tools.goldSide = v) }[e.target.id];
  if (set) { set(); if (!e.target.id.startsWith("tl-gold")) drawPanel(); }
});
document.addEventListener("submit", (e) => { if (e.target.id === "tl-find") { e.preventDefault(); send("trade_view", { name: $("tl-name").value }); } });
