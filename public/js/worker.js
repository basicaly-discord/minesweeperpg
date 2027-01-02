"use strict";
// The slow part of the stats runs here, away from the board, so the next game is never held up.
importScripts("/js/zini.js", "/js/guesses.js");
onmessage = async ({ data: r }) => {
  const { bv, zini, human, best } = ZiNi.solve(r.w, r.h, r.mines, 250);
  postMessage({ zini: { bv, zini, human, best } });
  postMessage({ guesses: await Guesses.find(r) });
};
