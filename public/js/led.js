"use strict";
// Three seven-segment digits for the mine counter and the timer.
const Led = (() => {
  // segments: a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle
  const SHAPES = {
    a: "1,0 12,0 9,3 4,3", b: "13,1 13,11 10,10 10,4", c: "13,12 13,22 10,19 10,13", d: "4,20 9,20 12,23 1,23",
    e: "0,12 3,13 3,19 0,22", f: "0,1 3,4 3,10 0,11", g: "1,11.5 3,10 10,10 12,11.5 10,13 3,13",
  };
  const ON = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g" };
  const digit = (ch, k) => `<g transform="translate(${k * 15 + 1} 1)">${Object.entries(SHAPES).map(([s, points]) => `<polygon points="${points}"${ON[ch].includes(s) ? ' class="on"' : ""}/>`).join("")}</g>`;
  function set(el, value) {
    const n = Math.max(-99, Math.min(999, Math.floor(Number(value)) || 0));
    const text = n < 0 ? "-" + String(-n).padStart(2, "0") : String(n).padStart(3, "0");
    if (el.dataset.v === text) return;
    el.dataset.v = text;
    el.setAttribute("aria-label", String(n));
    el.innerHTML = `<svg viewBox="0 0 45 25" width="61" height="34" aria-hidden="true">${[...text].map(digit).join("")}</svg>`;
  }
  return { set };
})();
