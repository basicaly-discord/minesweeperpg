"use strict";
// Everything players do with tools: finding, equipping, the market and trades.
// It works on the server's own tables, passed in once at startup.
const crypto = require("crypto");
const T = require("./tools");
const HOLD_MS = 12 * 3600000, FEE = 0.05, MAX_LISTINGS = 12, MAX_OFFERS = 8, OFFER_MS = 3 * 86400000, MIN_LEVEL = 5;
const WRENCH_RULE = "The Golden Wrench is always Contraband, and no other tool can be.";

module.exports = function toolroom({ db, touch, touchTool, touchMarket, send, sendMe, toast, pay, clean, addXP, isOnline, rand = () => crypto.randomInt(2 ** 40) / 2 ** 40 }) {
  const market = () => (db.market.state ||= { id: "state", serials: {}, sales: [], offers: {}, volume: 0 });
  const mine = (u) => Object.values(db.tools).filter((t) => t.owner === u.id);
  const own = (u, id) => { const t = typeof id === "string" && Object.hasOwn(db.tools, id) ? db.tools[id] : null; return t?.owner === u.id ? t : null; };
  const equipped = (u) => (u.equip || []).map((id) => own(u, id)).filter(Boolean);
  const chance = (p) => rand() * 100 < p;
  const whole = (v) => (Number.isSafeInteger(Number(v)) && v !== "" && v !== null ? Number(v) : NaN);

  function make(u, spec, from, bound = false) {
    const st = market(), model = `${spec.type}:${spec.rarity}`;
    const t = { id: "t" + crypto.randomBytes(8).toString("hex"), ...spec, best: spec.wear, serial: 0, owner: u.id, stones: [], wins: 0, tag: "", bound, created: Date.now(), freeAt: Date.now() + HOLD_MS, listing: null, log: [{ at: Date.now(), who: u.name, how: from }] };
    if (!bound) { t.serial = st.serials[model] = (st.serials[model] || 0) + 1; touchMarket(); }
    db.tools[t.id] = t; touchTool(t);
    return t;
  }
  const view = (t) => {
    const e = T.estimate(t, market().sales);
    return { id: t.id, type: t.type, name: T.fullName(t), rarity: t.rarity, finish: t.finish, wear: t.wear, best: t.best, band: T.wearBand(t.wear)[1], serial: t.serial, made: market().serials[`${t.type}:${t.rarity}`] || 0,
      power: T.power(t), stones: t.stones, sockets: T.socketsOf(t), mastery: T.mastery(t), wins: t.wins, tag: t.tag, fx: t.fx || {}, bound: !!t.bound, freeAt: t.freeAt, estimate: e.price, sales: e.sales, range: T.priceRange(e.price),
      price: t.listing?.price || 0, listedAt: t.listing?.at || 0, owner: t.owner, ownerName: db.users[t.owner]?.name || "?", log: t.log.slice(-12), repair: T.repairCost(t).iron, scrap: T.SCRAP_IRON[t.rarity] };
  };
  // why this account or tool cannot trade right now; empty when it can
  const accountBlock = (u) => (u.bannedUntil > Date.now() ? "This account cannot trade." : u.level < MIN_LEVEL ? `Trading unlocks at level ${MIN_LEVEL}.` : "");
  function toolBlock(t) {
    const holder = db.users[t.owner];
    return t.fx?.locked ? "Unlock it first." : t.bound ? "This tool is bound to its owner and cannot be traded." : t.freeAt > Date.now() ? "This tool is new here and cannot be traded yet." : (holder?.equip || []).includes(t.id) ? "Unequip it first." : "";
  }
  function handOver(t, to, how) {
    const from = db.users[t.owner];
    if (from) { from.equip = (from.equip || []).filter((id) => id !== t.id); touch(from); }
    t.owner = to.id; t.listing = null; t.freeAt = Date.now() + HOLD_MS;
    t.log = [...t.log.slice(-11), { at: Date.now(), who: to.name, how }];
    touchTool(t);
  }
  function liveOffers() {
    const st = market();
    for (const o of Object.values(st.offers)) if (Date.now() - o.at > OFFER_MS || !db.users[o.from] || !db.users[o.to]) { delete st.offers[o.id]; touchMarket(); }
    return Object.values(st.offers);
  }
  const offerView = (o) => ({ id: o.id, at: o.at, from: { id: o.from, name: db.users[o.from].name }, to: { id: o.to, name: db.users[o.to].name }, goldGive: o.goldGive, goldGet: o.goldGet,
    give: o.give.map((id) => db.tools[id]).filter(Boolean).map(view), get: o.get.map((id) => db.tools[id]).filter(Boolean).map(view), missing: o.give.length + o.get.length - [...o.give, ...o.get].filter((id) => db.tools[id]).length });
  function sendTools(u) {
    const offers = liveOffers().filter((o) => o.from === u.id || o.to === u.id).map(offerView);
    send(u.id, { t: "tools", tools: mine(u).map((t) => ({ ...view(t), work: workList(u, t) })), matched: T.matched(equipped(u)), equip: u.equip || [], stones: u.stones || {}, bonus: T.bonuses(equipped(u)), offers, block: accountBlock(u) });
  }
  const listings = () => Object.values(db.tools).filter((t) => t.listing && db.users[t.owner] && !(db.users[t.owner].bannedUntil > Date.now()));
  function sendMarket(u) {
    const st = market();
    send(u.id, { t: "market", rows: listings().sort((a, b) => b.listing.at - a.listing.at).slice(0, 400).map(view), sales: st.sales.slice(-25).reverse(), volume: st.volume, fee: FEE * 100, block: accountBlock(u) });
  }
  const refresh = (u) => { touch(u); sendMe(u); sendTools(u); };
  const addStone = (u, s) => { u.stones ||= {}; u.stones[s] = (u.stones[s] || 0) + 1; };
  const full = (u) => mine(u).length >= T.MAX_TOOLS;

  // Called for each paid, verified win. Adds bonuses to the account and says what happened.
  function onWin(u, mode, gains, run = {}) {
    const worn = equipped(u), b = T.bonuses(worn), extra = { gold: 0, iron: 0, xp: 0, gems: 0 }, found = {};
    // fractions become a chance of one more, so small bonuses still count on small rewards
    const part = (n) => Math.floor(n) + (chance((n % 1) * 100) ? 1 : 0);
    extra.gold = part((gains.gold * b.gold) / 100); extra.xp = part((gains.xp * b.xp) / 100);
    if (chance(b.iron)) extra.iron = 1;
    if (chance(b.gems)) extra.gems = 1;
    u.gold += extra.gold; u.iron += extra.iron; u.gems += extra.gems; if (extra.xp) addXP(u, extra.xp);
    for (const t of worn) {
      t.wins++; t.wear = +Math.min(0.999, t.wear + T.WEAR_PER_WIN * T.wearRate(t) * (1 - Math.min(80, b.care) / 100)).toFixed(4);
      touchTool(t);
    }
    const luck = 1 + b.luck / 100, odds = T.DROP[mode] || 0;
    if (chance(odds * luck) && !full(u)) found.tool = view(make(u, T.roll(rand), "Found on a board"));
    const rules = T.STONE_RULES, p = (rules.board[run.board] || 0) * luck;
    found.stones = [];
    if (run.eff >= rules.efficiency && chance(p)) found.stones.push("amethyst");
    if (run.time <= rules.target[run.board] && chance(p)) found.stones.push("emerald");
    found.stones.forEach((s) => addStone(u, s));
    return { extra, found };
  }
  const luckOf = (u) => 1 + T.bonuses(equipped(u)).luck / 100;
  function tryStone(u, stone, percent) {
    if (!chance(percent * luckOf(u))) return false;
    addStone(u, stone); touch(u); toast(u.id, `${T.STONES[stone].name} found!`);
    return true;
  }
  // rolled once for each verified win on a hard enough custom board. Luck bonuses do not raise it
  function onHardWin(u, percent) {
    if (!chance(percent)) return null;
    const t = make(u, { type: "wrench", rarity: T.CONTRABAND, finish: "plain", wear: 0 }, "Contraband, found on a hard board");
    touch(u); toast(u.id, "CONTRABAND! You found the Golden Wrench.");
    return view(t);
  }
  const onFloor = (u, floor, boss) => (boss || floor >= T.STONE_RULES.floorFrom) && tryStone(u, "topaz", boss ? T.STONE_RULES.boss : T.STONE_RULES.floor);
  const onDuel = (u) => tryStone(u, "ruby", T.STONE_RULES.duel);
  const onLevel = (u) => { addStone(u, "sapphire"); toast(u.id, `Level ${u.level}! You got a Sapphire.`); };
  // spare tools that could be used up to give this one their upgrades
  const donors = (u, t) => mine(u).filter((x) => x !== t && x.type === t.type && !x.listing && !x.fx?.locked && !(u.equip || []).includes(x.id)
    && ((x.fx?.temper || 0) > (t.fx?.temper || 0) || (x.fx?.reinforce || 0) > (t.fx?.reinforce || 0)));
  // why this upgrade cannot be done to this tool right now; empty when it can
  function workBlock(u, t, what) {
    const f = t.fx || {};
    if (what === "lock") return "";
    if (t.listing) return "Take it off the market first.";
    if (what === "temper" && (f.temper || 0) >= T.TEMPER_MAX) return "Fully tempered.";
    if (what === "reinforce" && (f.reinforce || 0) >= T.REINFORCE_MAX) return "Fully reinforced.";
    if (what === "restore" && t.best <= 0) return "It can already be repaired to mint.";
    if (what === "drill" && (f.drilled || T.socketsOf(t) >= 3)) return "No room for another socket.";
    if (what === "extract" && !t.stones.length) return "It has no stone set.";
    if (what === "plate" && (t.type === "wrench" || !T.PLATES[t.finish])) return "Its finish cannot be plated further.";
    if (what === "transfer" && !donors(u, t).length) return "Needs a spare tool of the same kind with higher upgrades.";
    if (what === "stack" && (f.stack || 0) >= T.STACK_MAX[t.rarity]) return "It cannot hold any more Emeralds.";
    return "";
  }
  const workList = (u, t) => Object.entries(T.WORK).map(([id, w]) => ({ id, name: id === "lock" && t.fx?.locked ? "Unlock" : w.name, text: w.text, cost: T.workCost(t, id), stone: id === "stack" ? "emerald" : "",
    why: workBlock(u, t, id), donors: id === "transfer" ? donors(u, t).map((x) => ({ id: x.id, label: `${T.fullName(x)} (temper ${x.fx?.temper || 0}, reinforce ${x.fx?.reinforce || 0})` })) : undefined }));
  // what each upgrade does to the tool; returns the line to show
  const WORKS = {
    temper: (u, t) => { t.fx.temper = (t.fx.temper || 0) + 1; return `Tempered to level ${t.fx.temper}.`; },
    reinforce: (u, t) => { t.fx.reinforce = (t.fx.reinforce || 0) + 1; return `Reinforced to level ${t.fx.reinforce}.`; },
    restore: (u, t) => { t.best = +Math.max(0, t.best - T.RESTORE_STEP).toFixed(4); t.wear = t.best; return `Restored. It now repairs to ${t.best.toFixed(2)} wear.`; },
    drill: (u, t) => { t.fx.drilled = true; return "A new socket is ready."; },
    extract: (u, t) => { const s = t.stones.pop(); addStone(u, s); return `${T.STONES[s].name} returned to you.`; },
    plate: (u, t) => { t.finish = T.PLATES[t.finish][0]; return `Plated: ${T.FINISHES[t.finish].name}.`; },
    transfer(u, t, donor) {
      for (const k of ["temper", "reinforce"]) t.fx[k] = Math.max(t.fx[k] || 0, donor.fx?.[k] || 0);
      delete db.tools[donor.id]; touchTool(donor);
      return `Upgrades moved: temper ${t.fx.temper}, reinforce ${t.fx.reinforce}.`;
    },
    stack: (u, t) => { t.fx.stack = (t.fx.stack || 0) + 1; return `Emerald added. ${t.fx.stack} of ${T.STACK_MAX[t.rarity]} stacked.`; },
    lock: (u, t) => { t.fx.locked = !t.fx.locked; return t.fx.locked ? "Locked." : "Unlocked."; },
  };
  // a tool made to order by an administrator. Returns the reason if it cannot be made
  function grant(to, spec, by) {
    const st = market(), type = String(spec.type), finish = String(spec.finish || "plain"), rarity = whole(spec.rarity);
    if (!Object.hasOwn(T.TYPES, type) || !Object.hasOwn(T.FINISHES, finish) || !T.RARITIES[rarity]) return { error: "Pick a tool, rarity and finish." };
    if (!T.fits(type, rarity)) return { error: WRENCH_RULE };
    const number = (v, most, usual) => (v === undefined || v === null || v === "" ? usual : Number(String(v).replace(",", ".")));
    const within = (n) => Math.min(0.999, Math.max(0, n)); // 1 means fully battered, not a mistake
    const wear = within(number(spec.wear, 0.999, 0)), best = Math.min(wear, within(number(spec.best, 0.999, wear))), wins = number(spec.wins, 1e6, 0), serial = number(spec.serial, 1e9, 0), copies = number(spec.copies, 20, 1);
    if (!Number.isFinite(wear) || !Number.isFinite(best)) return { error: "Wear is a number from 0 (mint) to 1 (battered)." };
    if (!Number.isInteger(wins) || wins < 0 || wins > 1e6 || !Number.isInteger(serial) || serial < 0 || serial > 1e9) return { error: "Wins and serial must be whole numbers." };
    if (!Number.isInteger(copies) || copies < 1 || copies > 20) return { error: "Give between 1 and 20 at a time." };
    if (serial && copies > 1) return { error: "A serial number belongs to one tool. Set How many to 1, or leave the serial empty." };
    const model = `${type}:${rarity}`;
    if (serial && Object.values(db.tools).some((t) => t.type === type && t.rarity === rarity && t.serial === serial)) return { error: "That serial is already taken for this tool and rarity." };
    const stones = (Array.isArray(spec.stones) ? spec.stones : []).filter((s) => Object.hasOwn(T.STONES, s)).slice(0, 3);
    if (mine(to).length + copies > T.MAX_TOOLS) return { error: `A player can hold ${T.MAX_TOOLS} tools.` };
    let made;
    for (let n = 0; n < copies; n++) {
      made = make(to, { type, rarity, finish, wear: +wear.toFixed(4) }, `Given by ${by}`, !!spec.bound);
      Object.assign(made, { best: +best.toFixed(4), wins, stones: [...stones], tag: clean(spec.tag, 20), freeAt: Date.now() });
      // the chosen number takes the place of the next one in line
      if (serial) { st.serials[model] = Math.max(made.serial ? made.serial - 1 : st.serials[model] || 0, serial); made.serial = serial; touchMarket(); }
      touchTool(made);
    }
    touch(to); if (isOnline(to.id)) { sendMe(to); sendTools(to); }
    return { name: T.fullName(made), rarity: T.RARITIES[rarity], copies };
  }
  // an administrator changing or removing a tool someone already has. Returns the reason if it cannot be done
  function edit(to, spec) {
    const t = own(to, spec.toolId); if (!t) return { error: "That tool is not theirs any more." };
    const name = T.fullName(t);
    if (spec.remove) { delete db.tools[t.id]; to.equip = (to.equip || []).filter((id) => id !== t.id); touchTool(t); return { name }; }
    const type = String(spec.type), finish = String(spec.finish), rarity = whole(spec.rarity), wins = whole(spec.wins), stack = whole(spec.stack);
    const wear = Number(String(spec.wear).replace(",", "."));
    if (!Object.hasOwn(T.TYPES, type) || !Object.hasOwn(T.FINISHES, finish) || !T.RARITIES[rarity]) return { error: "Pick a tool, rarity and finish." };
    if (!T.fits(type, rarity)) return { error: WRENCH_RULE };
    if (spec.wear === "" || !(wear >= 0 && wear <= 1)) return { error: "Wear is a number from 0 (mint) to 1 (battered)." };
    if (!(wins >= 0 && wins <= 1e6)) return { error: "Wins must be a whole number." };
    if (!(stack >= 0 && stack <= T.STACK_MAX[rarity])) return { error: `A ${T.RARITIES[rarity]} tool stacks 0 to ${T.STACK_MAX[rarity]} Emeralds.` };
    if (type !== t.type || rarity !== t.rarity) {
      // serial numbers count up per kind and rarity, so a changed tool takes the next one
      if (t.serial) { const st = market(), model = `${type}:${rarity}`; t.serial = st.serials[model] = (st.serials[model] || 0) + 1; touchMarket(); }
      to.equip = (to.equip || []).filter((id) => id !== t.id); // they may already carry one of this kind
    }
    const w = +Math.min(0.999, wear).toFixed(4);
    // wear only moves the best repair point when it drops below it
    Object.assign(t, { type, finish, rarity, wear: w, best: Math.min(t.best, w), wins, tag: clean(spec.tag, 20), bound: !!spec.bound, listing: null,
      stones: (Array.isArray(spec.stones) ? spec.stones : []).filter((s) => Object.hasOwn(T.STONES, s)).slice(0, 3) });
    t.fx = spec.clear ? { stack } : { ...t.fx, stack };
    touchTool(t);
    return { name: T.fullName(t) };
  }
  const toolsOf = (u) => mine(u).map(view);
  // takes a deleted account's tools out of the world
  function release(id) {
    for (const t of Object.values(db.tools)) if (t.owner === id) { delete db.tools[t.id]; touchTool(t); }
    for (const o of Object.values(market().offers)) if (o.from === id || o.to === id) { delete market().offers[o.id]; touchMarket(); }
  }

  const handlers = {
    tools(u) {
      if (!u.toolStart) { u.toolStart = true; const t = make(u, { type: "trowel", rarity: 0, finish: "plain", wear: 0.3 }, "Starter tool", true); u.equip = [...(u.equip || []), t.id].slice(0, T.SLOTS); touch(u); }
      sendTools(u);
    },
    tool_equip(u, msg) {
      const t = own(u, msg.id); if (!t) return;
      const now = equipped(u);
      if (now.includes(t)) { u.equip = now.filter((x) => x !== t).map((x) => x.id); return refresh(u); }
      if (t.listing) return toast(u.id, "Take it off the market first.");
      const keep = now.filter((x) => x.type !== t.type); // one of each kind
      if (keep.length >= T.SLOTS) return toast(u.id, `You can carry ${T.SLOTS} tools. Put one away first.`);
      u.equip = [...keep.map((x) => x.id), t.id]; refresh(u);
    },
    tool_repair(u, msg) {
      const t = own(u, msg.id); if (!t) return;
      if (t.wear - t.best < 0.001) return toast(u.id, "It is already in the best condition it can be.");
      if (!pay(u, T.repairCost(t))) return toast(u.id, "Not enough iron.");
      t.wear = t.best; touchTool(t); refresh(u);
    },
    tool_scrap(u, msg) {
      const t = own(u, msg.id); if (!t) return;
      if (t.fx?.locked) return toast(u.id, "Unlock it first.");
      if (t.listing || (u.equip || []).includes(t.id)) return toast(u.id, "Unequip it or take it off the market first.");
      delete db.tools[t.id]; touchTool(t);
      const iron = t.bound && !t.serial ? 0 : T.SCRAP_IRON[t.rarity]; u.iron += iron;
      toast(u.id, `Scrapped for ${iron} iron.`); refresh(u);
    },
    tool_socket(u, msg) {
      const t = own(u, msg.id), s = String(msg.stone); if (!t || !Object.hasOwn(T.STONES, s)) return;
      if (t.listing) return toast(u.id, "Take it off the market first.");
      if (!(u.stones?.[s] > 0)) return toast(u.id, "You do not have that stone.");
      if (t.stones.length >= T.socketsOf(t)) return toast(u.id, "No free socket. Pry a stone out first.");
      u.stones[s]--; t.stones.push(s); touchTool(t); refresh(u);
    },
    tool_pry(u, msg) {
      const t = own(u, msg.id), at = whole(msg.at); if (!t || !(at in t.stones)) return;
      if (t.listing) return toast(u.id, "Take it off the market first.");
      t.stones.splice(at, 1); touchTool(t); toast(u.id, "The stone broke as it came out."); refresh(u);
    },
    tool_name(u, msg) {
      const t = own(u, msg.id), tag = clean(msg.tag, 20); if (!t) return;
      if (u.mutedUntil > Date.now()) return toast(u.id, "You are muted, so you cannot engrave tools right now.");
      if (t.listing) return toast(u.id, "Take it off the market first.");
      if (tag === t.tag) return;
      if (tag && !pay(u, T.COST.name)) return toast(u.id, "Not enough gems.");
      t.tag = tag; touchTool(t); refresh(u);
    },
    tool_forge(u, msg) {
      const kind = msg.kind;
      if (kind !== "forge" && kind !== "forgeRare") return;
      if (full(u)) return toast(u.id, `You can hold ${T.MAX_TOOLS} tools. Sell or scrap some first.`);
      if (!pay(u, T.COST[kind])) return toast(u.id, "Not enough materials.");
      const t = make(u, T.roll(rand, { min: kind === "forgeRare" ? 2 : 0 }), "Forged");
      send(u.id, { t: "tool_new", tool: view(t) }); refresh(u);
    },
    // five of one rarity become one of the next
    tool_fuse(u, msg) {
      const ids = Array.isArray(msg.ids) ? [...new Set(msg.ids)].slice(0, 6) : [], set = ids.map((id) => own(u, id));
      if (set.length !== 5 || set.some((t) => !t)) return toast(u.id, "Pick five of your tools.");
      if (set.some((t) => t.rarity !== set[0].rarity) || set[0].rarity >= 4) return toast(u.id, "All five must have the same rarity, below Legendary.");
      if (set.some((t) => t.fx?.locked)) return toast(u.id, "Unlock them first.");
      if (set.some((t) => t.listing || (u.equip || []).includes(t.id))) return toast(u.id, "Unequip them or take them off the market first.");
      const wear = +(set.reduce((a, t) => a + t.wear, 0) / 5).toFixed(4), type = set[Math.floor(rand() * 5)].type, bound = set.some((t) => t.bound);
      for (const t of set) { delete db.tools[t.id]; touchTool(t); }
      const t = make(u, { ...T.roll(rand, { rarity: set[0].rarity + 1, type }), wear }, "Fused from five", bound);
      send(u.id, { t: "tool_new", tool: view(t) }); refresh(u);
    },
    tool_work(u, msg) {
      const t = own(u, msg.id), what = String(msg.what); if (!t || !Object.hasOwn(T.WORK, what)) return;
      const say = (text) => send(u.id, { t: "tool_say", id: t.id, text });
      const why = workBlock(u, t, what); if (why) return say(why);
      let donor;
      if (what === "transfer") { donor = donors(u, t).find((x) => x.id === msg.donor); if (!donor) return say("Pick the spare tool to take the upgrades from."); }
      const cost = T.workCost(t, what);
      if (what === "stack") { if (!(u.stones?.emerald > 0)) return say("You need 1 Emerald."); u.stones.emerald--; }
      else if (cost && !pay(u, cost)) return say("You cannot afford that.");
      t.fx = { ...t.fx };
      const line = WORKS[what](u, t, donor);
      touchTool(t); refresh(u); say(line);
    },
    market(u) { sendMarket(u); },
    market_sell(u, msg) {
      const t = own(u, msg.id), price = whole(msg.price); if (!t) return;
      const why = accountBlock(u) || toolBlock(t); if (why) return toast(u.id, why);
      const [lo, hi] = T.priceRange(T.estimate(t, market().sales).price);
      if (!(price >= lo && price <= hi)) return toast(u.id, `The price must be ${lo} to ${hi} gold for this tool.`);
      if (!t.listing && mine(u).filter((x) => x.listing).length >= MAX_LISTINGS) return toast(u.id, `You can list ${MAX_LISTINGS} tools at once.`);
      t.listing = { price, at: Date.now() }; touchTool(t); toast(u.id, `Listed for ${price} gold.`); sendTools(u); sendMarket(u);
    },
    market_cancel(u, msg) { const t = own(u, msg.id); if (!t?.listing) return; t.listing = null; touchTool(t); sendTools(u); sendMarket(u); },
    market_buy(u, msg) {
      const t = typeof msg.id === "string" && Object.hasOwn(db.tools, msg.id) ? db.tools[msg.id] : null, st = market(), seller = t && db.users[t.owner];
      if (!t?.listing || !seller || seller.bannedUntil > Date.now()) { toast(u.id, "That tool is no longer for sale."); return sendMarket(u); }
      if (seller.id === u.id) return toast(u.id, "That is your own listing.");
      const why = accountBlock(u); if (why) return toast(u.id, why);
      const price = t.listing.price;
      if (whole(msg.price) !== price) { toast(u.id, "The price just changed. Check it and try again."); return sendMarket(u); }
      if (full(u)) return toast(u.id, `You can hold ${T.MAX_TOOLS} tools.`);
      if (!pay(u, { gold: price })) return toast(u.id, "Not enough gold.");
      const fee = Math.floor(price * FEE); seller.gold += price - fee;
      st.sales = [...st.sales.slice(-399), { type: t.type, rarity: t.rarity, name: T.fullName(t), serial: t.serial, band: T.wearBand(t.wear)[1], traits: T.traits(t), price, at: Date.now() }];
      st.volume += price; touchMarket();
      handOver(t, u, `Bought for ${price} gold`); touch(seller);
      if (isOnline(seller.id)) { sendMe(seller); sendTools(seller); }
      toast(seller.id, `${u.name} bought your ${T.fullName(t)} for ${price} gold (${price - fee} after the fee).`);
      toast(u.id, `Bought ${T.fullName(t)} for ${price} gold.`); refresh(u); sendMarket(u);
    },
    trade_view(u, msg) {
      const name = clean(msg.name, 40).toLowerCase(), p = Object.values(db.users).find((x) => String(x.name).toLowerCase() === name);
      if (!p || p.id === u.id) return toast(u.id, "Player not found.");
      if ((p.blockedUsers || []).includes(u.id) || (u.blockedUsers || []).includes(p.id)) return toast(u.id, "You cannot trade with this player.");
      send(u.id, { t: "trade_view", id: p.id, name: p.name, block: accountBlock(p) && `${p.name} cannot trade yet.`, tools: mine(p).filter((t) => !toolBlock(t)).map(view) });
    },
    trade_offer(u, msg) {
      const p = typeof msg.to === "string" && Object.hasOwn(db.users, msg.to) ? db.users[msg.to] : null, st = market();
      const ids = (v) => (Array.isArray(v) && v.length <= 10 ? [...new Set(v.map(String))] : null), give = ids(msg.give), get = ids(msg.get);
      const goldGive = whole(msg.goldGive || 0), goldGet = whole(msg.goldGet || 0);
      if (!p || p.id === u.id || !give || !get || !(goldGive >= 0) || !(goldGet >= 0) || (goldGive && goldGet)) return toast(u.id, "That offer is not valid.");
      if ((p.blockedUsers || []).includes(u.id) || (u.blockedUsers || []).includes(p.id)) return toast(u.id, "You cannot trade with this player.");
      if (liveOffers().filter((o) => o.from === u.id).length >= MAX_OFFERS) return toast(u.id, `You can have ${MAX_OFFERS} offers open.`);
      const o = { id: "o" + crypto.randomBytes(6).toString("hex"), from: u.id, to: p.id, give, get, goldGive, goldGet, at: Date.now() };
      const why = offerProblem(o); if (why) return toast(u.id, why);
      if (u.gold < goldGive) return toast(u.id, "Not enough gold.");
      st.offers[o.id] = o; touchMarket();
      toast(u.id, `Offer sent to ${p.name}.`); toast(p.id, `${u.name} sent you a trade offer. See Tools, then Trades.`);
      sendTools(u); if (isOnline(p.id)) sendTools(p);
    },
    trade_answer(u, msg) {
      const st = market(), o = typeof msg.id === "string" && Object.hasOwn(st.offers, msg.id) ? st.offers[msg.id] : null;
      if (!o || (o.to !== u.id && o.from !== u.id)) return toast(u.id, "That offer is gone.");
      const other = db.users[o.from === u.id ? o.to : o.from], done = (text) => { delete st.offers[o.id]; touchMarket(); sendTools(u); if (other && isOnline(other.id)) { toast(other.id, text); sendMe(other); sendTools(other); } };
      if (!msg.yes) return done(`${u.name} ${o.from === u.id ? "withdrew" : "declined"} the trade offer.`);
      if (o.to !== u.id || Date.now() - o.at > OFFER_MS || !other) return;
      const a = other, why = offerProblem(o) || (a.gold < o.goldGive ? `${a.name} no longer has the gold.` : u.gold < o.goldGet ? "Not enough gold." : "");
      if (why) return toast(u.id, why);
      if (mine(u).length + o.give.length - o.get.length > T.MAX_TOOLS || mine(a).length + o.get.length - o.give.length > T.MAX_TOOLS) return toast(u.id, "One of you has no room for these tools.");
      a.gold += o.goldGet - o.goldGive; u.gold += o.goldGive - o.goldGet;
      o.give.forEach((id) => handOver(db.tools[id], u, `Traded from ${a.name}`)); o.get.forEach((id) => handOver(db.tools[id], a, `Traded from ${u.name}`));
      touch(a); touch(u); sendMe(u); toast(u.id, "Trade done."); done(`${u.name} accepted your trade.`);
    },
  };
  function offerProblem(o) {
    const a = db.users[o.from], b = db.users[o.to];
    const why = accountBlock(a) || accountBlock(b); if (why) return why;
    if (!o.give.length && !o.get.length) return "Add at least one tool.";
    for (const [ids, owner] of [[o.give, a], [o.get, b]]) for (const id of ids) {
      const t = Object.hasOwn(db.tools, id) ? db.tools[id] : null;
      if (!t || t.owner !== owner.id) return "One of these tools has changed hands.";
      const block = toolBlock(t); if (block) return `${T.fullName(t)}: ${block}`;
    }
    // the same guard as the market: gold can only pay for tools of about that worth, and a trade cannot be a gift of riches
    const worth = (ids) => ids.reduce((s, id) => s + T.estimate(db.tools[id], market().sales).price, 0), give = worth(o.give) + o.goldGive, get = worth(o.get) + o.goldGet;
    if (Math.max(give, get) > Math.max(5, Math.min(give, get) * 4)) return "This trade is too one-sided. Neither side may be worth more than four times the other.";
    return "";
  }
  const showcase = (u) => equipped(u).map(view);
  return { handlers, onHardWin, onWin, onFloor, onDuel, onLevel, release, grant, edit, toolsOf, sendTools, showcase, make, market, view, equipped };
};
