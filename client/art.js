"use strict";
// The "Sharp" board art, drawn for BVForge as SVG so it stays crisp at any zoom.
const BoardArt = (() => {
  const wrap = (view, body) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${view}'>${body}</svg>`;
  const spikes = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d='M29 14 32 ${a % 90 ? 5.5 : 3}l3 ${a % 90 ? 8.5 : 11}z' transform='rotate(${a} 32 32)'/>`).join("");
  const mine = wrap("0 0 64 64", `<defs><radialGradient id='b' cx='.36' cy='.32' r='.75'><stop offset='0' stop-color='#6d747c'/><stop offset='.45' stop-color='#2c3137'/><stop offset='1' stop-color='#0c0e11'/></radialGradient></defs><g fill='#14171a' stroke='#14171a' stroke-width='1.5' stroke-linejoin='round'>${spikes}</g><circle cx='32' cy='32' r='18.5' fill='url(#b)'/><path d='M19 40a16 16 0 0 0 26 0' fill='none' stroke='#525a63' stroke-width='1.6' stroke-linecap='round'/><ellipse cx='25.5' cy='24.5' rx='5' ry='3.6' fill='#fff' opacity='.9' transform='rotate(-38 25.5 24.5)'/>`);
  const flag = wrap("0 0 64 64", `<defs><linearGradient id='c' x1='0' x2='1' y2='.3'><stop offset='0' stop-color='#ff5a4d'/><stop offset='1' stop-color='#c01818'/></linearGradient></defs><path d='M17 54q15-8 30 0z' fill='#22262b'/><rect x='24' y='10' width='4.4' height='42' rx='2' fill='#22262b'/><path d='M28 12c8-4 13 4 21 1v19c-8 3-13-5-21-1z' fill='url(#c)' stroke='#8c1010' stroke-width='1.6' stroke-linejoin='round'/><path d='M31 16c5-1.600 9 2.500 14 2' fill='none' stroke='#fff' stroke-width='2' stroke-linecap='round' opacity='.45'/>`);
  const head = (x, face) => `<g transform='translate(${x} 0)'><circle cx='32' cy='32' r='27' fill='url(#y)' stroke='#5b4300' stroke-width='3'/><ellipse cx='24' cy='16' rx='10' ry='5' fill='#fff' opacity='.5' transform='rotate(-20 24 16)'/><g fill='none' stroke='#2a1e00' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>${face}</g></g>`;
  const dot = (x, y, r) => `<circle cx='${x}' cy='${y}' r='${r}' fill='#2a1e00' stroke='none'/>`;
  const faces = wrap("0 0 256 64", `<defs><radialGradient id='y' cx='.4' cy='.3' r='.8'><stop offset='0' stop-color='#ffec6b'/><stop offset='.7' stop-color='#ffcb1f'/><stop offset='1' stop-color='#eda500'/></radialGradient></defs>` +
    head(0, `${dot(23, 27, 3.6)}${dot(41, 27, 3.6)}<path d='M20 39q12 11 24 0'/>`) + head(64, `${dot(23, 25, 4.4)}${dot(41, 25, 4.4)}<circle cx='32' cy='43' r='5.500' fill='#7a2d12'/>`) +
    head(128, `<path d='m19 22 8 8m0-8-8 8m18-8 8 8m0-8-8 8M21 46q11-10 22 0'/>`) + head(192, `<path d='M13 23h38' stroke-width='3'/><path d='M16 24h14v4a7 7 0 0 1-14 0zM34 24h14v4a7 7 0 0 1-14 0z' fill='#1b1b1b' stroke-width='2'/><path d='M21 41q11 9 22 0'/>`));
  const url = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  const on = "[data-art=sharp]";
  const css = () => `body${on}{--mine:${url(mine)};--flag:${url(flag)};--face-set:${url(faces)}}
${on} .cell::after{image-rendering:auto}
${on} .cell.flag::after{background:var(--flag) center/86% no-repeat;filter:drop-shadow(0 1px 0 rgba(255,255,255,.35))}
${on} .cell.mine::after,${on} .cell.boom::after,${on} .cell.zmine::after{background:var(--mine) center/90% no-repeat;filter:drop-shadow(0 0 1px rgba(255,255,255,.75))}
${on} #smiley::before{background-image:var(--face-set);image-rendering:auto}
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => { const m = `${url(NumberArt.svg("sharp", n))} center 55%/84% 84% no-repeat`; return [`#board`, `.replay-board`, `.mini-board`].map((b) => `${on} ${b}${b === ".mini-board" ? "" : ":not([data-nums]),"}${b === ".mini-board" ? "" : `${on} ${b}[data-nums=classic]`}>.cell.n${n}::after`).join(",").replace(/:not\(\[data-nums\]\),/g, `:not([data-nums])>.cell.n${n}::after,`) + `{-webkit-mask:${m};mask:${m}}`; }).join("\n")}`;
  function init() { const s = document.createElement("style"); s.textContent = css(); document.head.appendChild(s); }
  return { init, css, mine, flag, faces };
})();
if (typeof module !== "undefined") module.exports = BoardArt;
