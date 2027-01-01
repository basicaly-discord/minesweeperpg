"use strict";
// Board digits drawn as our own artwork, so a style looks the same on every device.
// Each digit is a stroke on a 10×14 grid; a style changes the pen and the shape.
const NumberArt = (() => {
  const PATHS = {
    1: "M2.5 4 L5.5 1.5 V12.5",
    2: "M2 4 C2 1 8 .8 8 4.2 C8 6.5 4 9 2 12.5 H8.3",
    3: "M2.2 2.2 C5 .2 8.3 1.6 7.8 4.2 C7.5 6 6 6.8 4.2 6.8 C6.5 6.8 8.4 7.8 8.2 9.8 C7.9 13 4 13.4 1.8 11.6",
    4: "M6.8 12.8 V1.5 L1.5 9.3 H8.8",
    5: "M7.8 1.6 H2.8 L2.4 6.6 C5 5 8.3 6.2 8.2 9.4 C8 13 4 13.5 1.8 11.6",
    6: "M7.4 1.8 C3.8 2 2 6 2 9 C2 14 8.3 13.7 8.2 9.4 C8.1 5.6 3.6 5.6 2.3 8",
    7: "M1.8 1.7 H8.2 C6 5 4.6 8.5 4.2 12.8",
    8: "M5 6.7 C1.8 6.7 1.8 1.4 5 1.4 C8.2 1.4 8.2 6.7 5 6.7 C1.4 6.7 1.4 12.7 5 12.7 C8.6 12.7 8.6 6.7 5 6.7",
  };
  // flat foot and head strokes that turn a plain digit into a serif one
  const SERIFS = { 1: "M2.5 12.5 H8.5", 4: "M5 12.8 H8.6", 7: "M1.8 1.7 V3.8", 2: "M8.3 12.5 V10.8", 5: "M7.8 1.6 V3.2" };
  const STYLES = {
    skinny: { w: 1.05, sx: 0.66 },
    fat: { w: 3.5, sx: 1.06, cap: "butt", join: "miter" },
    round: { w: 2.7, sx: 1, cap: "round", join: "round" },
    wide: { w: 1.9, sx: 1.34 },
    book: { w: 1.7, sx: 0.96, serif: true, cap: "butt" },
    hand: { w: 1.6, sx: 1, wobble: true, cap: "round", join: "round" },
    slant: { w: 2.1, sx: 0.9, skew: -13 },
    type: { w: 1.25, sx: 0.92, serif: true, cap: "square" },
    hollow: { w: 3.6, sx: 1, inner: 1.5, cap: "round", join: "round" },
    sharp: { w: 3.1, sx: 1, cap: "butt", join: "miter" }, // the classic digits in the sharp board art
    dots: { w: 2.1, sx: 1, dash: "0 2.35", cap: "round" },
  };
  function svg(id, n) {
    const s = STYLES[id], pen = (w, color) =>
      `fill='none' stroke='${color}' stroke-width='${w}' stroke-linecap='${s.cap || "round"}' stroke-linejoin='${s.join || "round"}'${s.dash ? ` stroke-dasharray='${s.dash}'` : ""}`;
    const d = PATHS[n] + (s.serif && SERIFS[n] ? " " + SERIFS[n] : "");
    // handwritten digits lean a little, each its own way
    const tilt = s.wobble ? [-7, 5, -4, 6, -6, 4, -3, 7][n - 1] : 0;
    const transform = `translate(5 7) rotate(${tilt}) skewX(${s.skew || 0}) scale(${s.sx} 1) translate(-5 -7)`;
    const body = s.inner
      ? `<mask id='m' maskUnits='userSpaceOnUse' x='-5' y='-5' width='20' height='24'><rect x='-5' y='-5' width='20' height='24' fill='white'/><path d='${d}' ${pen(s.inner, "black")}/></mask><path d='${d}' ${pen(s.w, "black")} mask='url(#m)'/>`
      : `<path d='${d}' ${pen(s.w, "black")}/>${s.wobble ? `<path d='${d}' ${pen(0.7, "black")} transform='translate(.55 -.35)'/>` : ""}`;
    return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-3 -1.5 16 17'><g transform='${transform}'>${body}</g></svg>`;
  }
  const css = () => Object.keys(STYLES).flatMap((id) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
    const url = `url("data:image/svg+xml,${encodeURIComponent(svg(id, n))}") center/100% 100% no-repeat`;
    // only direct children, so each board or preview follows its own data-nums
    return `[data-nums=${id}]>.cell.n${n}::after{-webkit-mask:${url};mask:${url}}`;
  })).join("\n");
  function init() {
    const style = document.createElement("style");
    style.textContent = css();
    document.head.appendChild(style);
  }
  return { init, svg, css, STYLES };
})();
if (typeof module !== "undefined") module.exports = NumberArt;
