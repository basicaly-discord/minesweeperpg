"use strict";
// Turning a drawn lesson into a game, its answers, and mirrored or turned copies of it.
const Lesson = (() => {
  const S = typeof Solver !== "undefined" ? Solver : require("./solver");
  function build(rows) {
    const t = rows.join("");
    const game = { w: rows[0].length, h: rows.length, mine: [...t].map((c) => (c === "*" || c === "F" ? 1 : 0)), open: [...t].map((c) => (c === "o" ? 1 : 0)) };
    const flags = [...t].flatMap((c, i) => (c === "F" ? [i] : []));
    const known = new Set(flags), safe = new Set(), mines = new Set(), by = new Set();
    for (let more = true; more; ) {
      more = false;
      for (const d of S.deduce(game, known)) {
        for (const s of d.safe) if (!safe.has(s)) { safe.add(s); by.add(d.id); more = true; }
        for (const m of d.mines) if (!known.has(m)) { known.add(m); mines.add(m); by.add(d.id); more = true; }
      }
    }
    return { game, flags, safe, mines, by };
  }
  // 0..7: every way of turning and mirroring the drawing
  function turn(rows, way) {
    let out = rows.map((r) => [...r]);
    if (way & 1) out = out.map((r) => r.reverse());
    if (way & 2) out = out.reverse();
    if (way & 4) out = out[0].map((_, x) => out.map((r) => r[x]));
    return out.map((r) => r.join(""));
  }
  return { build, turn };
})();
if (typeof module !== "undefined") module.exports = Lesson;
