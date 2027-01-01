"use strict";
// Word filter for chat, private messages and community updates. It sees through capitals, accents, stretched
// letters, dots between letters and the usual number swaps, but only hits whole words, so "Scunthorpe" is safe.
// The built-in list is slurs and telling people to hurt themselves. It is encoded only so nobody has to read it here.
const DEFAULTS = Buffer.from("bmlnZ2VyCm5pZ2dhCmZhZ2dvdApmYWcKa2lrZQpzcGljCmNoaW5rCmdvb2sKdHJhbm55CndldGJhY2sKcGFraQpyZXRhcmQKa3lzCmtpbGwgeW91cnNlbGYKa2lsbCB1cnNlbGY=", "base64").toString("utf8").split("\n");
const SWAPS = { a: "a4@", e: "e3", i: "i1!", o: "o0", s: "s5$", t: "t7", g: "g9", b: "b8" };
const LIMIT = 300;
const plain = (ch) => ch.normalize("NFKD").replace(/[\p{M}\u00ad\u200b-\u200f\u2060\ufeff]/gu, "").toLowerCase();
const escape = (s) => s.replace(/[\\\]^$.*+?()[{}|/-]/g, "\\$&");

// one word per line from the admin panel; a star at the end also matches longer words
function parse(text) {
  const list = (Array.isArray(text) ? text.join("\n") : String(text || "")).split(/[\n,]/).map((w) => [...w.trim()].map(plain).join("").replace(/\s+/g, " ").trim().slice(0, 30));
  return [...new Set(list)].filter((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length >= 2).slice(0, LIMIT);
}
function pattern(word) {
  const star = word.endsWith("*"), parts = (star ? word.slice(0, -1) : word).split(" ").map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").match(/(.)\1*/gu) || []);
  const run = (r) => { const c = [...r][0], n = [...r].length; return `[${escape(SWAPS[c] || c)}]${n > 1 ? `{${n},}` : "+"}`; };
  const end = star ? "[\\p{L}\\p{N}]*" : "(?:e?s|z)?", whole = parts.map((p) => p.map(run).join("[._\\-*~]{0,3}")).join("[\\s._\\-*~]{0,3}");
  const letters = parts.flat().flatMap((r) => [...r]), spaced = letters.length > 2 ? "|" + letters.map((c) => `[${escape(SWAPS[c] || c)}]`).join("\\s{1,2}") : "";
  return `(?:${whole}${end}${spaced})`;
}
function makeFilter(extra = []) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...DEFAULTS, ...extra].map(pattern).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  return (text) => {
    // compare a simplified copy, then hide the same stretch of the original
    const from = []; let simple = "", at = 0;
    for (const ch of String(text)) { const p = plain(ch); for (let i = 0; i < p.length; i++) from.push([at, at + ch.length]); simple += p; at += ch.length; }
    let out = "", done = 0;
    for (const m of simple.matchAll(re)) {
      const a = from[m.index][0], b = from[m.index + m[0].length - 1][1];
      out += text.slice(done, a) + [...text.slice(a, b)].map((c) => (/\s/.test(c) ? c : "\u2022")).join(""); done = b;
    }
    return out + text.slice(done);
  };
}
// Names have no spaces to lean on, so slurs of five letters or more are also looked for inside longer ones.
function badName(name, hide) {
  if (hide(String(name)) !== String(name) || hide(String(name).replace(/[_\d-]+/g, " ")) !== String(name).replace(/[_\d-]+/g, " ")) return true;
  const back = { 4: "a", "@": "a", 3: "e", 1: "i", "!": "i", 0: "o", 5: "s", $: "s", 7: "t", 9: "g", 8: "b" };
  const bare = [...String(name)].map(plain).join("").replace(/[4@31!05$798]/g, (c) => back[c]).replace(/[^\p{L}]/gu, "").replace(/(.)\1{2,}/gu, "$1$1");
  return DEFAULTS.some((w) => w.replace(/ /g, "").length >= 5 && bare.includes(w.replace(/ /g, "")));
}
module.exports = { badName, makeFilter, parse, DEFAULTS };
