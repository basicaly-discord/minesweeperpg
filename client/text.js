"use strict";
// Message text: Discord-style formatting and emojis, for chat, private messages and community updates.
// Everything is escaped first; the only HTML that comes out is made here.
const Text = (() => {
  // our own pictures. The squares use the player's theme and board art.
  const square = (cls) => `cell ${cls}`;
  const OWN = {
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, square(`open n${n}`)])),
    mine: square("open mine"), boom: square("open boom"), flag: square("flag"), wrong: square("open mine wrong"), tile: square(""), empty: square("open"), "50/50": "em-fifty",
    smiley: "em-face em-f0", oh: "em-face em-f1", dead: "em-face em-f2", cool: "em-face em-f3",
  };
  const ALIAS = { "5050": "50/50", bomb: "mine", explode: "boom", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", lol: "joy", like: "thumbsup", "+1": "thumbsup", "-1": "thumbsdown", love: "heart", lit: "fire", gg: "trophy", party: "tada" };
  const SETS = {
    Minesweeper: Object.keys(OWN).sort((a, b) => (Number(a) || 99) - (Number(b) || 99)),
    Faces: { grin: "😀", joy: "😂", rofl: "🤣", slight_smile: "🙂", wink: "😉", blush: "😊", heart_eyes: "😍", sunglasses: "😎", thinking: "🤔", neutral: "😐", eyeroll: "🙄", smirk: "😏", sleepy: "😴", sweat: "😅", cry: "😢", sob: "😭", angry: "😠", rage: "😡", scream: "😱", flushed: "😳", pleading: "🥺", salute: "🫡", nerd: "🤓", clown: "🤡", skull: "💀", cold: "🥶", hot: "🥵", exploding_head: "🤯", partying: "🥳", melting: "🫠" },
    Hands: { thumbsup: "👍", thumbsdown: "👎", clap: "👏", wave: "👋", pray: "🙏", muscle: "💪", ok: "👌", handshake: "🤝", fingers_crossed: "🤞", eyes: "👀", brain: "🧠", raised_hands: "🙌" },
    Things: { heart: "❤️", broken_heart: "💔", fire: "🔥", star: "⭐", sparkles: "✨", hundred: "💯", check: "✅", cross: "❌", warning: "⚠️", question: "❓", exclamation: "❗", tada: "🎉", gift: "🎁", trophy: "🏆", gold_medal: "🥇", silver_medal: "🥈", bronze_medal: "🥉", crown: "👑", gem: "💎", coin: "🪙", clock: "⏱️", calendar: "📅", megaphone: "📣", pin: "📌", lock: "🔒", unlock: "🔓", hammer: "🔨", pickaxe: "⛏️", crossed_swords: "⚔️", shield: "🛡️", dice: "🎲", mouse: "🖱️", keyboard: "⌨️", bug: "🐛", rocket: "🚀", zap: "⚡", snowflake: "❄️", christmas_tree: "🎄", four_leaf_clover: "🍀", coffee: "☕", pizza: "🍕", poop: "💩" },
  };
  const CHARS = Object.assign({}, SETS.Faces, SETS.Hands, SETS.Things), names = [...SETS.Minesweeper, ...Object.keys(CHARS)];
  const safe = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const find = (name) => { const k = String(name).toLowerCase(), n = Object.hasOwn(ALIAS, k) ? ALIAS[k] : k; return Object.hasOwn(OWN, n) || Object.hasOwn(CHARS, n) ? n : ""; };
  function emoji(name) {
    const n = find(name); if (!n) return "";
    return Object.hasOwn(OWN, n) ? `<span class="em ${OWN[n]}" role="img" aria-label="${n}" title=":${n}:">${n === "50/50" ? "50/50" : ""}</span>` : `<span class="em-char" role="img" aria-label="${n}" title=":${n}:">${CHARS[n]}</span>`;
  }
  const STYLE = /\*\*(?!\s)([^]+?)\*\*(?!\*)|__(?!\s)([^]+?)__|~~(?!\s)([^]+?)~~|\|\|([^]+?)\|\||(?<![\w*])\*(?![\s*])([^*]+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?![\s_])([^_]+?)(?<!\s)_(?!\w)/;
  const TAGS = [["<b>", "</b>"], ["<u>", "</u>"], ["<s>", "</s>"], ['<span class="spoiler" role="button" tabindex="0" title="Show">', "</span>"], ["<i>", "</i>"], ["<i>", "</i>"]];
  function style(s, depth = 0) {
    let out = "";
    for (let m; depth < 6 && (m = STYLE.exec(s)); ) {
      const k = m.slice(1).findIndex((x) => x !== undefined), [open, close] = TAGS[k];
      out += safe(s.slice(0, m.index)) + open + style(m[k + 1], depth + 1) + close; s = s.slice(m.index + m[0].length);
    }
    return out + safe(s);
  }
  // opts.game(text) turns run links into tokens; opts.links allows web addresses (updates only)
  function inline(text, opts = {}) {
    const kept = [], keep = (html) => `\ue000${kept.push(html) - 1}\ue001`;
    let s = String(text).replace(/[\ue000\ue001]/g, "");
    s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<code>${safe(c)}</code>`));
    if (opts.game) s = opts.game(s, keep);
    if (opts.links) s = s.replace(/https:\/\/[^\s<>"'\ue000\ue001]+[^\s<>"'.,!?;:)*_~|\ue000\ue001]/g, (u) => keep(`<a href="${safe(u)}" target="_blank" rel="noopener noreferrer nofollow">${safe(u)}</a>`));
    s = s.replace(/:([a-z0-9_+/-]{1,20}):/gi, (all, n) => (find(n) ? keep(emoji(n)) : all));
    return style(s).replace(/\ue000(\d+)\ue001/g, (_, i) => kept[i]);
  }
  // only emojis, so they can be shown large
  function onlyEmoji(text) {
    const rest = String(text).replace(/:([a-z0-9_+/-]{1,20}):/gi, (all, n) => (find(n) ? "\u2764" : all)).replace(/\s/g, "");
    return rest.length > 0 && rest.length <= 30 && /^(?:\p{Extended_Pictographic}|[\u200d\ufe0f\u20e3]|\p{Emoji_Modifier}|\p{Regional_Indicator})+$/u.test(rest);
  }
  // headings, lists, quotes and paragraphs
  function block(text, opts) {
    const out = []; let list = "", para = [];
    const closeList = () => { if (list) { out.push(`</${list}>`); list = ""; } }, flush = () => { if (para.length) { out.push(`<p>${inline(para.join("\n"), opts).replace(/\n/g, "<br>")}</p>`); para = []; } };
    for (const line of String(text).split("\n")) {
      const head = /^(#{1,3}) +(\S.*)$/.exec(line), item = /^(?:([-*])|\d{1,3}\.) +(\S.*)$/.exec(line), quote = /^> ?(.*)$/.exec(line);
      if (!item) closeList();
      if (head) { flush(); const n = head[1].length + 2; out.push(`<h${n}>${inline(head[2], opts)}</h${n}>`); }
      else if (item) { flush(); const kind = item[1] ? "ul" : "ol"; if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inline(item[2], opts)}</li>`); }
      else if (quote) { flush(); out.push(`<blockquote>${inline(quote[1], opts)}</blockquote>`); }
      else if (!line.trim()) flush();
      else para.push(line);
    }
    closeList(); flush(); return out.join("");
  }
  // for places that only show plain text
  const bare = (text) => String(text).replace(/:([a-z0-9_+/-]{1,20}):/gi, (all, n) => (find(n) ? CHARS[find(n)] || "" : all)).replace(/\*\*|__|~~|\|\||`/g, "").replace(/ {2,}/g, " ").trim();
  return { bare, SETS, CHARS, OWN, names, emoji, find, inline, block, onlyEmoji };
})();
if (typeof module !== "undefined") module.exports = Text;
