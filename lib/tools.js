"use strict";
// Tradable tools: what they are, how they wear, and what they are worth. No state is kept here.
const RARITIES = ["Common", "Uncommon", "Rare", "Epic", "Legendary", "Contraband"];
const CONTRABAND = 5; // outside the normal ladder: never forged, fused or found on an ordinary win
const ODDS = [60, 25, 10.5, 4, 0.5]; // percent
// value = the bonus at each rarity, for a tool in perfect condition
const TYPES = {
  trowel: { name: "Trowel", stat: "gold", text: "% more gold from wins", value: [10, 16, 25, 40, 60] },
  brush: { name: "Brush", stat: "xp", text: "% more XP from wins", value: [8, 12, 18, 26, 40] },
  shovel: { name: "Shovel", stat: "iron", text: "% chance of 1 extra iron per win", value: [6, 10, 16, 25, 40] },
  detector: { name: "Detector", stat: "gems", text: "% chance of 1 gem per win", value: [0.5, 1, 1.5, 2.5, 4] },
  probe: { name: "Probe", stat: "luck", text: "% better chance of finding tools and stones", value: [8, 12, 20, 30, 50] },
  pliers: { name: "Pliers", stat: "care", text: "% slower wear on all equipped tools", value: [10, 18, 28, 40, 60] },
  // exists only as Contraband, and is better than any Legendary
  wrench: { name: "Golden Wrench", stat: "gold", also: "xp", text: "% more gold and XP from wins, wears half as fast", value: [0, 0, 0, 0, 0, 75], only: 5, wear: 0.5 },
};
const STONES = {
  ruby: { name: "Ruby", stat: "gold", value: 10 }, sapphire: { name: "Sapphire", stat: "xp", value: 8 }, topaz: { name: "Topaz", stat: "iron", value: 6 },
  amethyst: { name: "Amethyst", stat: "gems", value: 0.5 }, emerald: { name: "Emerald", stat: "luck", value: 10 },
};
// Each stone comes from one part of the game only. Chances are percent; "find luck" raises them.
const STONE_RULES = {
  efficiency: 100, // amethyst: a paid win at this efficiency or better
  target: { beginner: 10, intermediate: 50, expert: 150 }, // emerald: a paid win at or under this many seconds
  board: { beginner: 5, intermediate: 20, expert: 50 }, // chance for both of those
  floor: 4, floorFrom: 3, boss: 35, // topaz: dungeon floors from the third on, and bosses
  duel: 30, // ruby: a rated duel win
  // sapphire: one for every level gained
};
const STONE_SOURCE = {
  topaz: ["Dungeon", `Clear dungeon floors without radar: ${STONE_RULES.boss}% on a boss floor, ${STONE_RULES.floor}% on others from floor ${STONE_RULES.floorFrom}.`],
  amethyst: ["Efficiency", `Win a paid board at ${STONE_RULES.efficiency}% efficiency or better: ${Object.values(STONE_RULES.board).join(", ")}% on Beginner, Intermediate, Expert.`],
  emerald: ["Time", `Win a paid board in ${Object.values(STONE_RULES.target).join(", ")} seconds or less on Beginner, Intermediate, Expert: ${Object.values(STONE_RULES.board).join(", ")}%.`],
  sapphire: ["XP", "One every time you level up."],
  ruby: ["PvP", `Win a rated duel: ${STONE_RULES.duel}%.`],
};
const FINISHES = { plain: { name: "", odds: 80, price: 1 }, brass: { name: "Brass", odds: 12, price: 1.3 }, blued: { name: "Blued", odds: 6, price: 1.7 }, gilded: { name: "Gilded", odds: 2, price: 3 }, prismatic: { name: "Prismatic", odds: 0, price: 6 } }; // prismatic comes from the alchemy dip only
const SOCKETS = [0, 0, 1, 1, 2, 1];
const NORMAL_TYPES = Object.keys(TYPES).filter((k) => TYPES[k].only === undefined);
// the wrench is always Contraband and nothing else ever is
const fits = (type, rarity) => (TYPES[type].only === undefined ? rarity < CONTRABAND : rarity === TYPES[type].only);
const WEAR = [[0.07, "Mint", 1.5], [0.2, "Clean", 1.2], [0.45, "Used", 1], [0.7, "Worn", 0.8], [1.01, "Battered", 0.6]];
const BASE_PRICE = [8, 25, 90, 350, 1500, 3000], SCRAP_IRON = [1, 3, 8, 25, 80, 100], STONE_PRICE = 30;
const COST = { forge: { gold: 80, iron: 10 }, forgeRare: { gems: 20 }, name: { gems: 2 } };
const DROP = { beginner: 3, intermediate: 8, expert: 18, ng_beginner: 2, ng_intermediate: 6, ng_expert: 14, daily: 25, event: 20 }; // percent per paid win
const WEAR_PER_WIN = 0.004, SLOTS = 3, MAX_TOOLS = 200;

const wearBand = (wear) => WEAR.find(([max]) => wear < max);
const pick = (weights, rand) => { let r = rand() * weights.reduce((a, b) => a + b, 0); for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) < 0) return i; return 0; };
const roll = (rand, { rarity, type, min = 0 } = {}) => ({
  type: type || NORMAL_TYPES[Math.floor(rand() * NORMAL_TYPES.length)],
  rarity: rarity ?? Math.max(min, min ? min + pick(ODDS.slice(min), rand) : pick(ODDS, rand)),
  finish: Object.keys(FINISHES)[pick(Object.values(FINISHES).map((f) => f.odds), rand)],
  wear: +Math.min(0.999, rand() ** 1.2).toFixed(4),
});
// A tool can be fixed and upgraded. The level lives in t.fx.level, which older tools simply do not have.
const LEVEL_MAX = 5, LEVEL_STEP = 5, DISPLAY_MAX = 6;
const levelOf = (t) => t.fx?.level || 0;
const upgradeCost = (t) => ({ gold: 100 * (levelOf(t) + 1), iron: 8 * (levelOf(t) + 1) });
const strength = (t) => 1 + (LEVEL_STEP * levelOf(t)) / 100;
const wearRate = (t) => TYPES[t.type].wear || 1;
// wear takes up to 40% off a tool's bonus
const power = (t) => +(TYPES[t.type].value[t.rarity] * (1 - 0.4 * t.wear) * strength(t)).toFixed(2);
function bonuses(tools) {
  const sum = { gold: 0, xp: 0, iron: 0, gems: 0, luck: 0, care: 0 };
  for (const t of tools) {
    const { stat, also } = TYPES[t.type];
    sum[stat] += power(t); if (also) sum[also] += power(t);
    for (const s of t.stones || []) if (STONES[s]) sum[STONES[s].stat] += STONES[s].value;
  }
  for (const k of Object.keys(sum)) sum[k] = +sum[k].toFixed(2);
  return sum;
}
const serialFactor = (n) => (!n ? 0.5 : n === 1 ? 3 : n <= 10 ? 1.6 : n <= 100 ? 1.15 : 1);
const traits = (t) => wearBand(t.wear)[2] * FINISHES[t.finish].price * serialFactor(t.serial) * strength(t);
// Starts from the rarity's list price and leans on real sales of the same model as they come in.
function estimate(t, sales = []) {
  const same = sales.filter((s) => s.type === t.type && s.rarity === t.rarity).slice(-20), base = BASE_PRICE[t.rarity];
  let level = base;
  if (same.length) {
    const sorted = same.map((s) => s.price / s.traits).sort((a, b) => a - b), mid = sorted[Math.floor(sorted.length / 2)];
    level = (mid * same.length + base * 5) / (same.length + 5);
  }
  return { price: Math.max(1, Math.round(level * traits(t) + (t.stones || []).length * STONE_PRICE)), sales: same.length };
}
// Prices stay within reach of the estimate, so nobody can pass gold to a second account with a junk sale.
const priceRange = (price) => [Math.max(1, Math.floor(price / 4)), Math.max(5, price * 4)];
const repairCost = (t) => ({ iron: Math.max(1, Math.ceil((t.wear - t.best) * 30 * (t.rarity + 1))) });
const fullName = (t) => [FINISHES[t.finish].name, TYPES[t.type].name].filter(Boolean).join(" ");
module.exports = { CONTRABAND, NORMAL_TYPES, fits, LEVEL_MAX, LEVEL_STEP, DISPLAY_MAX, levelOf, upgradeCost, strength, wearRate, STONE_RULES, STONE_SOURCE, RARITIES, ODDS, TYPES, STONES, FINISHES, SOCKETS, WEAR, SCRAP_IRON, COST, DROP, WEAR_PER_WIN, SLOTS, MAX_TOOLS, wearBand, roll, power, bonuses, traits, estimate, priceRange, repairCost, fullName };
