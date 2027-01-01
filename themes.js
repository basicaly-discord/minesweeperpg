"use strict";
// Every theme draws its numbers, flag and mine from one sprite sheet (assets/tiles.png).
// The flag and mine are shown as drawn; the digits are used as stencils and filled with
// the theme's eight number colours. "Classic" uses the sprite's own colours.

const SPRITE_NUMBERS = ["#0000ff", "#008000", "#ff0000", "#000080", "#800000", "#008080", "#000000", "#808080"];
const NIGHT_NUMBERS = ["#74adff", "#5fd672", "#ff7b72", "#c3a6ff", "#ffa866", "#52d9d0", "#ffffff", "#b9bdc4"];

// desk, window, light edge, dark edge, text, input, title bar (from, to), covered square, open square, grid line
const t = (name, desk, win, hi, lo, ink, field, bar, bar2, cover, open, line, extra = {}) =>
  ({ name, desk, win, hi, lo, ink, field, bar, bar2, cover, open, line, ...extra });
const one = (c) => Array(8).fill(c);

const THEMES = {
  // free
  classic: t("Classic", "#008080", "#c0c0c0", "#ffffff", "#808080", "#000000", "#ffffff", "#000080", "#1084d0", "#c0c0c0", "#c0c0c0", "#808080", { nums: SPRITE_NUMBERS }),
  silver: t("Silver", "#4a6da7", "#ece9d8", "#ffffff", "#8f8c7c", "#111111", "#ffffff", "#0a3a9e", "#2767c9", "#d6d3c3", "#f3f1e7", "#aca899"),
  graph: t("Graph Paper", "#aebdc6", "#f3efe2", "#ffffff", "#8d999c", "#1f2c36", "#fffef8", "#2f4858", "#42657a", "#d8e1de", "#fdfcf4", "#9fbdd2"),
  clay: t("Terracotta", "#7b4a38", "#e2cab5", "#f8ece0", "#96705a", "#2d1a10", "#fbf4ec", "#6e3322", "#944c32", "#d0a488", "#efe0d2", "#b08a72"),
  sage: t("Garden Shed", "#4d5e45", "#cfd4bd", "#f1f3e6", "#7a8266", "#1f2618", "#f7f8ef", "#364628", "#546839", "#b5bd9a", "#e5e8d6", "#98a082"),
  plum: t("Plum Jam", "#3f2a3d", "#d9cbd6", "#f5edf3", "#877283", "#231520", "#fbf7fa", "#4d2547", "#73406a", "#c2abbd", "#ebe2e9", "#a592a0"),
  contrast: t("High Contrast", "#000000", "#000000", "#ffffff", "#ffffff", "#ffffff", "#000000", "#000000", "#000000", "#565656", "#000000", "#8a8a8a",
    { night: true, barInk: "#ffff00", accent: "#ffff00", nums: ["#66b3ff", "#4dff4d", "#ff6b6b", "#d2a8ff", "#ffb366", "#4dffff", "#ffffff", "#ffff66"] }),

  // earned through achievements
  handheld: t("Pocket LCD", "#3a3f4a", "#b9bdb0", "#e4e7da", "#6a6e61", "#16200f", "#d8dfbc", "#43356a", "#5d4c8c", "#a3b06a", "#c9d396", "#7d8a4c", { nums: one("#1c2a10"), unlock: "win25" }),
  ink: t("Newsprint", "#5d5a55", "#d8d4c8", "#fbf9f2", "#77736a", "#161512", "#f6f3ea", "#1a1a18", "#3d3b36", "#bcb7a8", "#eeeade", "#a39e90", { nums: one("#161512"), unlock: "streak10" }),
  hotdog: t("Hot Dog Stand", "#c40000", "#ffff00", "#ffffff", "#9a7b00", "#000000", "#ffffff", "#000000", "#000000", "#ffd400", "#fff7a8", "#c8a000", { unlock: "duel10" }),
  blueprint: t("Blueprint", "#0e2a52", "#17417a", "#5a8ccc", "#0a2446", "#eef5ff", "#123463", "#0a2446", "#1d5298", "#4577b8", "#123260", "#3c6aa8", { night: true, unlock: "floor10" }),
  amber: t("Amber Monitor", "#0f0a02", "#1c1406", "#6b4d14", "#060400", "#ffc247", "#120c03", "#3a2800", "#5c4000", "#4a360e", "#100b02", "#3a2a0a", { night: true, nums: one("#ffc247"), unlock: "lvl25" }),

  // shop
  forest: t("Pine Cabin", "#1f3326", "#c9b99a", "#efe4cc", "#74634a", "#1f1a10", "#f5eedd", "#23442c", "#3a6442", "#87a67a", "#e8dfc6", "#a8987a", { cost: { gold: 250 } }),
  ocean: t("Harbour", "#0f3247", "#bcd3de", "#eff8fc", "#557b8e", "#08202e", "#f5fbfe", "#0d3b56", "#1c6283", "#86b4c7", "#deedf3", "#93b4c3", { cost: { gold: 300 } }),
  dark: t("Night Shift", "#15171b", "#2b2f36", "#4a505b", "#121418", "#e6e8ec", "#202329", "#1b2a4a", "#2f4a7a", "#525966", "#1e2126", "#3b404a", { night: true, cost: { gold: 200 } }),
  charcoal: t("Coal Mine", "#0d0d0d", "#262523", "#4c4942", "#0c0c0b", "#e8e2d4", "#1a1917", "#3a2f18", "#5f4c1c", "#5a564e", "#1b1a18", "#3a372f", { night: true, cost: { gold: 200 } }),
  graphite: t("Drafting Table", "#2a2f36", "#434a55", "#6d7686", "#23272e", "#f0f3f7", "#343a43", "#20242b", "#3a4250", "#6a7482", "#2c3139", "#4b535f", { night: true, cost: { gold: 250 } }),
  dusk: t("Late Train", "#201d33", "#37324f", "#5f5886", "#18152a", "#ece8fa", "#2a2640", "#47307a", "#6e427e", "#60588c", "#262239", "#443e62", { night: true, cost: { gold: 300 } }),
  espresso: t("Espresso", "#1c120d", "#3a2a22", "#644b3e", "#160d09", "#f1e4d8", "#2c1f19", "#4a2c1a", "#704526", "#705343", "#2a1e18", "#4a372c", { night: true, cost: { gold: 300 } }),
  matrix: t("Green Screen", "#020502", "#0a140a", "#37692f", "#031003", "#9cf09c", "#050c05", "#0b220b", "#134a13", "#1d421d", "#040904", "#1e421e", { night: true, cost: { gems: 10 } }),
  frost: t("First Snow", "#31597c", "#d7e7f3", "#ffffff", "#6f93b1", "#0f2436", "#ffffff", "#1e4b78", "#35699c", "#a9cbe6", "#f2f8fd", "#b5cde0", { cost: { tokens: 120 }, season: "winter" }),
  blossom: t("Cherry Blossom", "#7c4560", "#f1d9e2", "#fff6f9", "#a5738a", "#33101f", "#fff8fa", "#7d2c4e", "#a34a6c", "#e5a9bd", "#fbeef2", "#d3a9b8", { cost: { tokens: 120 }, season: "spring" }),
  beach: t("Beach Towel", "#1f7f8c", "#f2dfae", "#fff6da", "#9d844c", "#2b1f08", "#fffaea", "#9c3322", "#b9512a", "#e9c877", "#fbf1d3", "#c9ad6e", { cost: { tokens: 120 }, season: "summer" }),
  harvest: t("Harvest", "#5a3418", "#e3c596", "#fbe9c8", "#8a6938", "#2a1604", "#fdf4e2", "#6e2f0d", "#954f18", "#d29a55", "#f4e3c1", "#b8955f", { cost: { tokens: 120 }, season: "autumn" }),
};

// How the digits on the board are drawn. "classic" uses the tile sheet; the rest are
// drawn from the fonts already on the player's computer, so nothing is downloaded.
const NUM_STYLES = {
  classic: { name: "Classic", desc: "The original tile sheet" },
  skinny: { name: "Skinny", desc: "Tall and narrow" },
  fat: { name: "Fat", desc: "Thick and heavy" },
  round: { name: "Rounded", desc: "Soft and chunky" },
  wide: { name: "Wide", desc: "Stretched out" },
  book: { name: "Bookish", desc: "Serif, like print" },
  hand: { name: "Handwritten", desc: "As if drawn by hand" },
  type: { name: "Typewriter", desc: "Even-width digits" },
  hollow: { name: "Outline", desc: "Drawn as outlines" },
  slant: { name: "Slanted", desc: "Leaning forward" },
  dots: { name: "Dotted", desc: "Made of dots" },
};

// Themes that existed before the redesign, mapped to the closest one that exists now.
const RETIRED = {
  teal95: "classic", paper: "graph", sand: "graph", linen: "graph", cream: "graph", parchment: "graph",
  slate: "silver", mist: "silver", pewter: "silver", harbour: "silver", olive: "sage", spruce: "sage",
};

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const mix = (a, b, p) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * p));
const lum = (h) => rgb(h).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
// nudge a colour towards black or white until it can be read on the given background
function readable(color, bg, min) {
  const toward = contrast("#ffffff", bg) > contrast("#000000", bg) ? "#ffffff" : "#000000";
  for (let p = 0; p <= 1; p += 0.05) {
    const c = mix(color, toward, p);
    if (contrast(c, bg) >= min) return c;
  }
  return toward;
}

// Shape and backdrop on top of the colours: [corner radius, covered-square bevel, desk pattern].
// Classic keeps the original look.
const flat = "none";
const grid = (c, n) => `linear-gradient(${c} 1px,transparent 1px) 0 0/${n}px ${n}px,linear-gradient(90deg,${c} 1px,transparent 1px) 0 0/${n}px ${n}px`;
const stripes = (c, deg, n) => `repeating-linear-gradient(${deg}deg,${c} 0 ${n}px,transparent ${n}px ${n * 2}px)`;
const dots = (c, n, r) => `radial-gradient(${c} ${r}px,transparent ${r + 0.5}px) 0 0/${n}px ${n}px`;
const SKINS = {
  silver: ["5px", "2px", flat], graph: ["0px", "1px", grid("rgba(40,70,100,.22)", 16)],
  clay: ["4px", "3px", stripes("rgba(0,0,0,.08)", 0, 14)], sage: ["3px", "3px", stripes("rgba(0,0,0,.09)", 90, 22)],
  plum: ["9px", "2px", dots("rgba(255,255,255,.1)", 18, 2)], contrast: ["0px", "3px", flat],
  handheld: ["3px", "1px", grid("rgba(0,0,0,.18)", 4)], ink: ["0px", "1px", stripes("rgba(0,0,0,.1)", 45, 2)],
  hotdog: ["0px", "4px", flat], blueprint: ["0px", "1px", grid("rgba(255,255,255,.13)", 24)],
  amber: ["0px", "1px", stripes("rgba(255,194,71,.06)", 0, 2)], matrix: ["0px", "1px", stripes("rgba(90,255,90,.07)", 90, 1)],
  forest: ["4px", "3px", stripes("rgba(0,0,0,.14)", 90, 30)], ocean: ["7px", "2px", stripes("rgba(255,255,255,.05)", 170, 9)],
  dark: ["6px", "2px", flat], frost: ["8px", "2px", dots("rgba(255,255,255,.35)", 26, 2)],
  blossom: ["10px", "2px", dots("rgba(255,214,228,.28)", 30, 4)], beach: ["6px", "3px", stripes("rgba(255,255,255,.14)", 90, 24)],
  harvest: ["4px", "3px", stripes("rgba(0,0,0,.12)", 135, 12)],
};

// The CSS custom properties the page needs for one theme.
function themeVars(id) {
  const th = THEMES[Object.hasOwn(THEMES, id) ? id : "classic"];
  const barInk = th.barInk || "#ffffff";
  const accent = th.accent || (th.night && contrast("#ffffff", th.bar2) >= 4.5 ? th.bar2 : th.bar);
  const nums = th.nums || (th.night ? NIGHT_NUMBERS : SPRITE_NUMBERS).map((c) => readable(c, th.open, 3.2));
  const vars = {
    desk: th.desk, win: th.win, hi: th.hi, lo: th.lo, ink: th.ink, field: th.field,
    bar: th.bar, bar2: th.bar2, "bar-ink": barInk, cover: th.cover, open: th.open, line: th.line,
    accent, "accent-ink": contrast("#ffffff", accent) >= contrast("#000000", accent) ? "#ffffff" : "#000000",
    edge: mix(th.lo, "#000000", th.night ? 0.2 : 0.5),
    zebra: mix(th.field, th.ink, 0.05),
    head: mix(th.win, th.ink, 0.07),
    dim: readable(mix(th.ink, th.field, 0.35), th.field, 4.5),
    danger: readable(th.night ? "#ff8a80" : "#a61c1c", th.win, 4.5),
    // a dark flag pole or mine needs a pale rim on dark squares
    glow: th.night ? "drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff)" : "none",
  };
  nums.forEach((c, i) => { vars["n" + (i + 1)] = c; });
  // "initial" leaves the bevel to the stylesheet, which scales it to each board's own squares
  const [radius, bevel, pattern] = SKINS[id] || ["0px", "initial", flat];
  Object.assign(vars, { radius, bevel, pattern });
  return vars;
}

module.exports = { THEMES, NUM_STYLES, RETIRED, SPRITE_NUMBERS, themeVars, contrast };
