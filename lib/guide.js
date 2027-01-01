"use strict";
// "How do I get it?" Questions and answers built from the numbers the game really uses, so they cannot drift.
const pct = (n) => `${+n.toFixed(2)}%`;
const money = (cost) => Object.entries(cost || {}).filter(([, v]) => v).map(([k, v]) => `${v.toLocaleString("en-US")} ${k}`).join(" + ");

module.exports = function guide({ ECON, Tools: T, ACH, SHOP, GEAR, CRAFT, WARES, QUESTS, RANKS, THEMES, goldFor, prize }) {
  const modes = [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["expert", "Expert"]];
  const plain = { gear: { pickaxe: 0 } }, maxed = { gear: { pickaxe: 5 } };
  const boards = (k) => modes.map(([id, name]) => `${name} ${ECON.modes[id][k]}`).join(", ");
  const list = (names) => names.join(", ");
  const quests = (k) => list(QUESTS.filter((q) => q[k]).map((q) => `${q.text.replace(/^(Challenge|Season): /, "")} (${q.scope}, ${q[k]})`));
  const rare = T.ODDS.slice(2), rareSum = rare.reduce((a, b) => a + b, 0);
  const rewards = (type) => ACH.filter((a) => a.reward?.type === type).map((a) => `${a.reward.label.replace(/ (theme|name font)$/, "")}: ${a.text}`);
  const shop = (type) => Object.values(SHOP).filter((i) => i.type === type).map((i) => `${i.name.replace(/^Title | theme$/g, "")} (${money(i.cost)})${i.season ? `, ${i.season} only` : ""}`);

  return [
    { title: "Money and XP", items: [
      ["How do I get gold?", [
        `Win boards: ${modes.map(([id, name]) => `${name} ${goldFor(plain, ECON.modes[id].gold)}`).join(", ")} gold per win (with a level 5 Pickaxe: ${modes.map(([id]) => goldFor(maxed, ECON.modes[id].gold)).join(", ")}).`,
        `Each board size pays only a set number of wins a day: ${boards("dailyPaidWins")}. Days reset at midnight UTC.`,
        "Also: dungeon floors and chests, duel wins, the daily reward (2 to 8 gold), quests, the weekly event, season rewards, selling tools on the market, and a Trowel or Ruby."]],
      ["How do I get iron?", [
        `Win boards: ${boards("iron")} iron. Gloves add 1 per level on boards that pay iron.`,
        `Also: dungeon floors, duel wins, the daily reward (20% chance of 1), scrapping tools (${T.RARITIES.map((r, i) => `${r} ${T.SCRAP_IRON[i]}`).join(", ")}), a Shovel or Topaz.`]],
      ["How do I get gems?", [
        "1 every time you level up, and more for achievements.",
        `Daily board win: ${pct(ECON.dailyGemChance)} chance. Every 7th day of daily rewards: 10% chance.`,
        "Dungeon: boss floors (15%), Golem (10%) and Den (8%) floors, goals and gems lying on the board.",
        `Quests: ${quests("gems")}. Weekly event top three: ${[1, 2, 3].map((p) => prize(p).gems).join(", ")}. Also season rewards, a Detector or Amethyst.`]],
      ["How do I get tokens (Snowflakes, Petals, Shells, Leaves)?", [
        `Season quests: ${quests("tokens")}.`, `Spend them on the seasonal title. Unused tokens turn into ${ECON.seasonEnd.goldPerToken} gold each when the season ends.`]],
      ["How do I level up?", [
        "Win boards and clear dungeon floors for XP. The next level needs your level times 100 XP.",
        `XP per win: ${boards("xp")}. An Amulet or Brush gives more. Each level gives 1 gem and 1 Sapphire.`]],
    ] },
    { title: "Tools", items: [
      ["How do I get a tool?", [
        `Find one on a paid win: ${modes.map(([id, name]) => `${name} ${pct(T.DROP[id])}`).join(", ")}, Daily ${pct(T.DROP.daily)}, event board ${pct(T.DROP.event)}.`,
        `Forge one for ${money(T.COST.forge)}, or a Rare or better one for ${money(T.COST.forgeRare)}.`,
        "Buy or trade with other players. Everyone also gets a starter Trowel the first time they open Tools."]],
      ["How do I get higher rarities?", [
        `A found or normal forged tool rolls: ${T.ODDS.map((o, i) => `${T.RARITIES[i]} ${pct(o)}`).join(", ")}.`,
        `The gem forge (${money(T.COST.forgeRare)}) starts at Rare: ${rare.map((o, i) => `${T.RARITIES[i + 2]} ${pct((o / rareSum) * 100)}`).join(", ")}.`,
        "Fuse 5 tools of the same rarity into 1 of the next, up to Legendary. This always works.",
        "Or buy one on the market. A Probe or Emerald helps you find more tools, but does not change their rarity."]],
      ["What is Contraband, and how do I get the Golden Wrench?", [
        `Contraband holds one item, the Golden Wrench: ${T.TYPES.wrench.value[5]}% more gold and XP from wins and half the wear. A Legendary Trowel or Brush still gives more in its one job.`,
        "Win a custom board with more than 100 squares and a difficulty of 2,500 or more, without radar or fast flags. Each such win has a 0.1% chance. It cannot be forged, fused or boosted by luck."]],
      ...T.NORMAL_TYPES.map((k) => T.TYPES[k]).map((type) => [`What does the ${type.name} do?`, [
        `Gives ${type.value.map((v, i) => `${T.RARITIES[i]} ${v}`).join(", ")} (${type.text}). These are mint values; wear takes up to 40% off.`,
        `Get it like any tool. Which of the ${T.NORMAL_TYPES.length} types you get is random, except when fusing (one of the five types you put in) or buying.`]]),
      ["What are finishes and wear?", [
        `Finish is luck when a tool is made: ${Object.values(T.FINISHES).filter((f) => f.odds).map((f) => `${f.name || "Plain"} ${f.odds}%`).join(", ")}. It changes the price, not the bonus.`,
        `Wear names, best first: ${T.WEAR.map(([, name]) => name).join(", ")}. Tools wear as you win with them. Repair with iron, back to the condition they started in.`]],
      ["When can I trade?", ["From level 5. A tool you have just received has to wait 12 hours. The starter Trowel cannot be traded."]],
    ] },
    { title: "Workshop", items: [
      ["Where do I upgrade a tool?", ["Open Tools, press Inspect on a tool and scroll to Workshop."]],
      ...Object.entries(T.WORK).map(([id, w]) => {
        const cost = T.workCost({ finish: "plain" }, id);
        return [`What does "${w.name}" do?`, [w.text, id === "stack" ? "Costs 1 Emerald." : id === "lock" ? "Free." : id === "plate" ? `Costs ${Object.values(T.PLATES).map(([, n]) => n).join(", ")} gems for the three steps.` : `${id === "temper" || id === "reinforce" ? "The first level costs" : "Costs"} ${money(cost)}.`]];
      }),
      ["Do tools get better on their own?", [`Yes. ${[...T.MASTERY].reverse().map(([wins, n]) => `${wins} wins with a tool: ${n}% stronger`).join("; ")}. Three equipped tools of the same rarity get +${T.SET_BONUS}%.`]],
    ] },
    { title: "Gemstones", items: [
      ...Object.entries(T.STONES).map(([id, s]) => [`How do I get ${s.name}?`, [T.STONE_SOURCE[id][1], `Set into a tool it gives +${s.value}${{ gold: "% gold", xp: "% XP", iron: "% chance of iron", gems: "% chance of a gem", luck: "% find luck" }[s.stat]}.`]]),
      ["Which tools can hold stones?", [`${T.RARITIES.map((r, i) => `${r} ${T.SOCKETS[i]}`).join(", ")}.`]],
    ] },
    { title: "Items and gear", items: [
      ["How do I get Radar and Shield Charms?", [
        ...Object.values(CRAFT).map((c) => `Craft a ${c.name} for ${money(c.cost)}. ${c.text}.`),
        `The dungeon merchant sells them (${Object.values(WARES).filter((w) => /Charm/.test(w.name)).map((w) => `${w.name} ${w.price} gold`).join(", ")}). Some dungeon relics and scrolls give them too.`]],
      ["How do I get gear?", [
        `Upgrade it under Progress > Gear, up to level 5. Price by level: ${[0, 1, 2, 3, 4].map((l) => `${l + 1}: ${money(ECON.gearCost(l))}`).join("; ")}.`,
        ...Object.values(GEAR).map((g) => `${g.name}: ${g.text}.`)]],
    ] },
    { title: "Looks", items: [
      ["How do I get themes?", [`Buy them: ${list(shop("theme"))}.`, `Earn them: ${rewards("theme").join("; ")}.`, `Free: ${list(Object.values(THEMES).filter((t) => !t.cost && !t.unlock).map((t) => t.name))}.`]],
      ["How do I get titles?", [`Buy them in the shop: ${list(shop("title"))}.`]],
      ["How do I get name fonts?", [`${rewards("textFont").join("; ")}.`, "Some fonts are only given by admins."]],
      ["Board art, number styles, sounds and profile pictures?", ["All free. Board art, animation and sounds are under Profile > Keys, Sound & Effects."]],
    ] },
    { title: "Ranks and awards", items: [
      ["How do I get a higher duel rank?", [`Win rated duels. ${RANKS.map(([min, name]) => `${name} ${min}+`).join(", ")}.`]],
      ["How do I get achievements and trophies?", ["They unlock by themselves when you meet the goal. The full lists are under Progress > Achievements and Trophies."]],
      ["How do I get weekly event medals?", [`Finish in the top three. Prizes: ${[1, 2, 3].map((p) => `${p}. ${prize(p).gold} gold and ${prize(p).gems} gem${prize(p).gems > 1 ? "s" : ""}`).join(", ")}. Everyone else who clears a board gets ${prize(4).gold} gold.`]],
      ["How do I start a club?", [`It costs ${ECON.clubCost.toLocaleString("en-US")} gold. Joining one is free.`]],
    ] },
  ];
};
