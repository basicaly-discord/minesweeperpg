"use strict";
// Board art. "Sharp" is drawn here as SVG; the picture sets are in assets/boards, with their credits.
const BoardArt = (() => {
  // by: shown in the picker. Sets with a sheet bring their own colours; the first three follow the theme and number style.
  const SETS = {
    classic: { name: "Classic", by: "Kazukiokumura, CC BY-SA 4.0" },
    sharp: { name: "Sharp", by: "BVForge" }, pixel: { name: "Pixel", by: "BVForge" },
    retro: { name: "Retro", by: "howeverice, CC0", sheet: 1, faces: "retro" },
    night: { name: "Night", by: "FrostC, CC BY-SA 4.0", sheet: 1, faces: "retro" },
    treasure: { name: "Treasure", by: "Joe Strout, Clint Bellanger and Kenney, CC BY-SA 3.0", sheet: 1 },
    clean: { name: "Clean", by: "Nathan Upchurch, CC BY-SA 4.0", sheet: 1, faces: "clean" },
    cleandark: { name: "Clean Dark", by: "Nathan Upchurch, CC BY-SA 4.0", sheet: 1, faces: "cleandark" },
  };
  const ORDER = ["cover", "open", 1, 2, 3, 4, 5, 6, 7, 8, "flag", "mine", "boom", "wrong"];
  // each tile is 128 wide with an 8 pixel border on both sides, so everything is measured in cells
  const at = (k) => `calc(var(--cell)*${-(k * 1.125 + 0.0625)}) calc(var(--cell)*-.0625)`;
  const sheetCss = (id) => {
    const b = `[data-art=${id}] :is(#board,.replay-board,.mini-board)>.cell`, base = `{background:url(/assets/boards/${id}.png) ${at(0)}/calc(var(--cell)*15.75) auto no-repeat;border:0;border-radius:0}`, tile = (k) => `{background-position:${at(ORDER.indexOf(k))}}`;
    return `${b}${base}
${b}::after{display:none}
${b}:is(.open,.down,.wait)${tile("open")}
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${b}.open.n${n}${tile(n)}`).join("\n")}
${b}.flag${tile("flag")}
${b}:is(.mine,.zmine)${tile("mine")}
${b}.boom${tile("boom")}
${b}.wrong${tile("wrong")}
${b}.wrong::before{display:none}
${b}.late.late.late${base}`;
  };
  function preview(id) {
    const s = SETS[id], show = ["cover", "flag", 1, 2, 3, "mine"];
    if (s.sheet) return show.map((k) => `<i style="background:url(/assets/boards/${id}.png) ${at(ORDER.indexOf(k))}/calc(var(--cell)*15.75) auto"></i>`).join("");
    // the first three are drawn by hand here, so the art in use cannot restyle its neighbour's preview
    const sharp = id === "sharp", pic = (k) => (sharp ? `${url(k === "flag" ? flag : mine)} center/88% no-repeat` : `var(--tiles) ${k === "flag" ? 90 : 100}% 0/1100% 100% no-repeat`);
    const raised = "border:3px solid;border-color:var(--hi) var(--lo) var(--lo) var(--hi);background:var(--cover)", flat = "box-shadow:inset 1px 1px var(--line);background:var(--open)", crisp = id !== "pixel" ? "" : "image-rendering:pixelated;";
    const sheet = id === "classic" ? classicSheet : "var(--tiles-pixel)";
    return show.map((k) => {
      const digit = typeof k === "number", m = digit && (sharp ? `${numberMask(k)}` : `var(--tiles) ${(k - 1) * 10}% 0/1100% 100% no-repeat`);
      const inner = k === "cover" ? "" : digit ? `<b style='${crisp}background:var(--n${k});-webkit-mask:${m};mask:${m}'></b>` : `<b style='${crisp}background:${pic(k)}'></b>`;
      return `<i style="--tiles:${sheet};position:relative;${k === "cover" || k === "flag" ? raised : flat}">${inner}</i>`;
    }).join("");
  }
  const wrap = (view, body) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${view}'>${body}</svg>`;
  const spikes = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d='M29 14 32 ${a % 90 ? 5.5 : 3}l3 ${a % 90 ? 8.5 : 11}z' transform='rotate(${a} 32 32)'/>`).join("");
  const mine = wrap("0 0 64 64", `<defs><radialGradient id='b' cx='.36' cy='.32' r='.75'><stop offset='0' stop-color='#6d747c'/><stop offset='.45' stop-color='#2c3137'/><stop offset='1' stop-color='#0c0e11'/></radialGradient></defs><g fill='#14171a' stroke='#14171a' stroke-width='1.5' stroke-linejoin='round'>${spikes}</g><circle cx='32' cy='32' r='18.5' fill='url(#b)'/><path d='M19 40a16 16 0 0 0 26 0' fill='none' stroke='#525a63' stroke-width='1.6' stroke-linecap='round'/><ellipse cx='25.5' cy='24.5' rx='5' ry='3.6' fill='#fff' opacity='.9' transform='rotate(-38 25.5 24.5)'/>`);
  const flag = wrap("0 0 64 64", `<defs><linearGradient id='c' x1='0' x2='1' y2='.3'><stop offset='0' stop-color='#ff5a4d'/><stop offset='1' stop-color='#c01818'/></linearGradient></defs><path d='M17 54q15-8 30 0z' fill='#22262b'/><rect x='24' y='10' width='4.4' height='42' rx='2' fill='#22262b'/><path d='M28 12c8-4 13 4 21 1v19c-8 3-13-5-21-1z' fill='url(#c)' stroke='#8c1010' stroke-width='1.6' stroke-linejoin='round'/><path d='M31 16c5-1.600 9 2.500 14 2' fill='none' stroke='#fff' stroke-width='2' stroke-linecap='round' opacity='.45'/>`);
  const head = (x, face) => `<g transform='translate(${x} 0)'><circle cx='32' cy='32' r='27' fill='url(#y)' stroke='#5b4300' stroke-width='3'/><ellipse cx='24' cy='16' rx='10' ry='5' fill='#fff' opacity='.5' transform='rotate(-20 24 16)'/><g fill='none' stroke='#2a1e00' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>${face}</g></g>`;
  const dot = (x, y, r) => `<circle cx='${x}' cy='${y}' r='${r}' fill='#2a1e00' stroke='none'/>`;
  const faces = wrap("0 0 256 64", `<defs><radialGradient id='y' cx='.4' cy='.3' r='.8'><stop offset='0' stop-color='#ffec6b'/><stop offset='.7' stop-color='#ffcb1f'/><stop offset='1' stop-color='#eda500'/></radialGradient></defs>` +
    head(0, `${dot(23, 27, 3.6)}${dot(41, 27, 3.6)}<path d='M20 39q12 11 24 0'/>`) + head(64, `${dot(23, 25, 4.4)}${dot(41, 25, 4.4)}<circle cx='32' cy='43' r='5.500' fill='#7a2d12'/>`) +
    head(128, `<path d='m19 22 8 8m0-8-8 8m18-8 8 8m0-8-8 8M21 46q11-10 22 0'/>`) + head(192, `<path d='M13 23h38' stroke-width='3'/><path d='M16 24h14v4a7 7 0 0 1-14 0zM34 24h14v4a7 7 0 0 1-14 0z' fill='#1b1b1b' stroke-width='2'/><path d='M21 41q11 9 22 0'/>`));
  const url = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}")`;
  const on = "[data-art=sharp]";
  const css = () => `body${on}{--mine:${url(mine)};--flag:${url(flag)};--face-set:${url(faces)}}
${on} .cell::after{image-rendering:auto}
${on} .cell.flag::after{background:var(--flag) center/86% no-repeat;filter:drop-shadow(0 1px 0 rgba(255,255,255,.35))}
${on} .cell.mine::after,${on} .cell.boom::after,${on} .cell.zmine::after{background:var(--mine) center/90% no-repeat;filter:drop-shadow(0 0 1px rgba(255,255,255,.75))}
${on} #smiley::before{background-image:var(--face-set);image-rendering:auto}
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => { const m = `${url(NumberArt.svg("sharp", n))} center 55%/84% 84% no-repeat`; return [`#board`, `.replay-board`, `.mini-board`].map((b) => `${on} ${b}${b === ".mini-board" ? "" : ":not([data-nums]),"}${b === ".mini-board" ? "" : `${on} ${b}[data-nums=classic]`}>.cell.n${n}::after`).join(",").replace(/:not\(\[data-nums\]\),/g, `:not([data-nums])>.cell.n${n}::after,`) + `{-webkit-mask:${m};mask:${m}}`; }).join("\n")}`;
  const classicSheet = "url(/assets/boards/classic.png)";
  const numberMask = (n) => `${url(NumberArt.svg("sharp", n))} 50% 62%/88% 88% no-repeat`;
  function init() { const s = document.createElement("style"); s.textContent = `body[data-art=classic]{--tiles:${classicSheet}}\n[data-art=classic] .cell::after{image-rendering:auto}\n` + css() + Object.keys(SETS).filter((k) => SETS[k].sheet).map(sheetCss).join("\n") + Object.entries(SETS).filter(([, s]) => s.faces).map(([k, s]) => `\n[data-art=${k}] #smiley::before{background-image:url(/assets/boards/${s.faces}-faces.png);image-rendering:auto}`).join("") + `\n[data-art=treasure] #smiley::before{background-image:${url(faces)};image-rendering:auto}`; document.head.appendChild(s); }
  return { init, css, mine, flag, faces, SETS, ORDER, preview };
})();
if (typeof module !== "undefined") module.exports = BoardArt;
