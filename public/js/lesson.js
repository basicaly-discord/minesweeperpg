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
  // the solution one deduction at a time, each with the sentence that explains it
  function steps(rows) {
    const { game, flags } = build(rows), known = new Set(flags), safe = new Set(), mines = new Set(), out = [];
    const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    for (;;) {
      const d = S.deduce(game, known).find((x) => x.safe.some((i) => !safe.has(i)) || x.mines.some((i) => !known.has(i)));
      if (!d) return out;
      const newSafe = d.safe.filter((i) => !safe.has(i)), newMines = d.mines.filter((i) => !known.has(i));
      const nums = d.from.map((i) => S.number(game, i));
      const result = [newMines.length ? `${count(newMines.length, "square")} must be ${newMines.length > 1 ? "mines" : "a mine"}` : "", newSafe.length ? `${count(newSafe.length, "square")} ${newSafe.length > 1 ? "are" : "is"} safe` : ""].filter(Boolean).join(" and ");
      const why = {
        clear: `The marked ${nums[0]} already has all its mines.`,
        count: `The marked ${nums[0]} needs exactly as many mines as it has hidden squares left.`,
        11: "The marked 1s share their one mine, and one of them touches nothing the other cannot.",
        12: "The marked 2 needs one more mine than the 1, and has one square the 1 cannot reach.",
        121: "Read the marked 1-2-1: the mines sit under the 1s.",
        1221: "Read the marked 1-2-2-1: the mines sit under the 2s.",
        reduce: "Take the known mines off the marked numbers, then compare what is left.",
        overlap: "Compare the two marked numbers: see which hidden squares they share and which they do not.",
        chain: "Try the ways of placing mines beside the marked numbers. Only one answer fits here.",
      }[d.id];
      newSafe.forEach((i) => safe.add(i)); newMines.forEach((i) => { known.add(i); mines.add(i); });
      out.push({ from: d.from, safe: [...safe], mines: [...mines], text: `${why} So ${result}.` });
    }
  }
  // 0..7: every way of turning and mirroring the drawing
  function turn(rows, way) {
    let out = rows.map((r) => [...r]);
    if (way & 1) out = out.map((r) => r.reverse());
    if (way & 2) out = out.reverse();
    if (way & 4) out = out[0].map((_, x) => out.map((r) => r[x]));
    return out.map((r) => r.join(""));
  }
  return { build, turn, steps };
})();
if (typeof module !== "undefined") module.exports = Lesson;
