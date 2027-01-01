"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const Text = require("../client/text"), Words = require("../lib/words"), { loadServer, addPlayer } = require("./helpers");

test("messages are formatted and never let HTML through", () => {
  const f = (s) => Text.inline(s);
  assert.equal(f("**UNBAN FRIDAY**"), "<b>UNBAN FRIDAY</b>");
  assert.equal(f("*a* __b__ ~~c~~ `**d**`"), "<i>a</i> <u>b</u> <s>c</s> <code>**d**</code>");
  assert.equal(f("***x***"), "<b><i>x</i></b>");
  for (const s of ["X_x_ and snake_case_name", "2 * 3 * 4", "a ** b", "**", "||", ":nope:", "10:30:45"]) assert.equal(f(s), s);
  for (const s of ["<img src=x onerror=alert(1)>", "**<script>alert(1)</script>**", "`<b>`", ":<i>:", "\ue0000\ue001<b>", "||<svg onload=1>||"]) assert.doesNotMatch(f(s), /<(img|script|svg)|<b>$|onerror=alert\(1\)>$/i);
  const link = Text.inline('https://a.b/"onmouseover="x javascript:alert(1)', { links: true }); assert.match(link, /href="https:\/\/a\.b"|href="https:\/\/a\.b\/"/); assert.doesNotMatch(link, /onmouseover="x/); assert.doesNotMatch(link, /href="javascript/);
  assert.match(f("**a ~~b** c~~"), /^<b>a ~~b<\/b> c~~$/, "tags never cross");
  assert.match(Text.block("# Hi\n- a\n- b\n\ntext\nmore"), /^<h3>Hi<\/h3><ul><li>a<\/li><li>b<\/li><\/ul><p>text<br>more<\/p>$/);
});
test("emojis resolve by name, and only-emoji messages are noticed", () => {
  for (const n of ["1", "8", "mine", "flag", "50/50", "5050", "smiley", "fire", "thumbsup"]) assert.ok(Text.inline(`:${n}:`).startsWith("<span class=\"em"), n);
  assert.equal(Text.find("constructor"), ""); assert.equal(Text.find("__proto__"), "");
  assert.ok(Text.onlyEmoji(":mine: 🔥")); assert.ok(!Text.onlyEmoji("gg :mine:")); assert.ok(!Text.onlyEmoji("123"));
});
test("the word filter catches disguises but leaves normal words alone", () => {
  const hide = Words.makeFilter(Words.parse("badword\ngoof*\nlol ok")), bad = (s) => assert.match(hide(s), /\u2022/, s), ok = (s) => assert.equal(hide(s), s);
  for (const s of ["badword", "BADWORDS", "b.a.d.w.o.r.d", "b4dw0rd", "baaadwooord", "b a d w o r d", "b\u00e1dword", "bad\u200bword", "**badword**", "goofy", "lol ok"]) bad(s);
  for (const s of ["bad word play", "mybadwordy", "Scunthorpe", "Niger and Nigeria", "spicy chinks".split(" ")[0], "raccoon", "10:30", "pakistan", "fagus", "skys the limit"]) ok(s);
  for (const w of Words.DEFAULTS) bad(w);
  assert.equal(hide("hey badword!"), "hey " + "\u2022".repeat(7) + "!");
  const t = Date.now(); hide("i1!".repeat(1000)); hide("a4".repeat(1500)); assert.ok(Date.now() - t < 500);
});
test("only admins can post updates, and posts are cleaned, filtered and listed", () => {
  const S = loadServer({ ADMIN_USERS: "X_x" }), boss = addPlayer(S, "X_x"), p = addPlayer(S, "player");
  S.handlers.admin_save_update(p.u, { title: "a", text: "b" }); S.handlers.admin_words(p.u, { words: "hello" }); assert.equal(S.db.updates.length, 0); assert.equal(S.db.blockedWords.length, 0);
  S.handlers.admin_words(boss.u, { words: "zonk\n\nzonk" }); assert.deepEqual([...S.db.blockedWords], ["zonk"]);
  S.handlers.admin_save_update(boss.u, { title: "**UNBAN FRIDAY**", text: "line 1\r\nline 2 zonk\u0000", type: "nonsense", pin: true });
  const post = S.db.updates[0]; assert.equal(post.title, "**UNBAN FRIDAY**"); assert.equal(post.text, "line 1\nline 2 \u2022\u2022\u2022\u2022"); assert.equal(post.type, "news");
  S.handlers.admin_save_update(boss.u, { id: post.id, title: "New", text: "t", type: "event" }); assert.equal(S.db.updates[0].type, "news"); assert.equal(S.db.updates.length, 1); assert.ok(S.db.updates[0].edited);
  S.handlers.admin_save_update(boss.u, { id: 99, title: "New", text: "t" }); assert.equal(S.db.updates.length, 1);
  S.handlers.admin_delete_update(p.u, { id: post.id }); assert.equal(S.db.updates.length, 1);
  S.handlers.admin_delete_update(boss.u, { id: post.id }); assert.equal(S.db.updates.length, 0);
});
