"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const Video = require("../lib/video"), Words = require("../lib/words"), { startServer, tmpDir } = require("./helpers");
const run = (x = {}) => ({ gameId: 7, w: 4, h: 4, m: 2, mode: "beginner", result: "Won", time: 3.5, created: Date.now() - 9e8, ownerId: "u1", player: "ann", nums: [0, 1, 1, 1, 0, 1, 0, 1, 1, 2, 1, 1, 1, 0, 1, 0], mines: [6, 13], frames: [[0, [0, 1, 4, 5, 8, 9], [], [], 0, "reveal"], [1200, [], [6], [], 6, "flag"], [3500, [2, 3, 7, 10, 11, 12, 14, 15], [6], [], 2, "reveal"]], cursor: [], ...x });
const boxes = (b) => { const out = {}; for (let i = 0; i < b.length; ) { const n = b.readUInt32BE(i); out[b.toString("latin1", i + 4, i + 8)] = b.subarray(i + 8, i + n); i += n; } return out; };

test("a run becomes a well formed MP4 and PNG", () => {
  for (const r of [run(), run({ result: "Lost", frames: [[0, [0], [13], [], 0, "reveal"], [900, [], [13], [6], 6, "reveal"]] }), run({ frames: [[0, [0], [], [], 0, "reveal"]], time: 0 }), run({ time: 900 })]) {
    const v = Video.mp4(r), top = boxes(v); assert.deepEqual(Object.keys(top), ["ftyp", "moov", "mdat"]);
    const m = top.mdat; let i = 0, n = 0; while (i < m.length) { const len = m.readUInt32BE(i); assert.equal(m[i + 4], n ? 0x41 : 0x65); i += 4 + len; n++; } assert.equal(i, m.length); assert.ok(n >= 2);
    const at = v.indexOf("stco"); assert.equal(v.readUInt32BE(at + 12), v.indexOf("mdat") + 4, "the samples are where the index says");
    const ms = v.readUInt32BE(v.indexOf("mvhd") + 20); assert.ok(ms <= 63500 && ms >= 2500);
    const p = Video.png(r), { width, height } = Video.size(r); assert.equal(p.readUInt32BE(16), width); assert.equal(p.readUInt32BE(20), height);
    const d = p.indexOf("IDAT"); assert.equal(zlib.inflateSync(p.subarray(d + 4, d + 4 + p.readUInt32BE(d - 4))).length, (width * 3 + 1) * height);
  }
});
test("link previews: bots get the video page, hidden and missing runs give nothing away", async () => {
  const dataFile = path.join(tmpDir("video"), "data.json"), games = { 7: run(), 8: run({ gameId: 8, mode: "Daily", created: Date.now() }), 9: run({ gameId: 9, ownerId: "u2", player: "<script>x" }) };
  const { loadServer } = require("./helpers"), S = loadServer(), u1 = S.newUser("ann", "secret123"), u2 = S.newUser("shy", "secret123"); u1.id = "u1"; u2.id = "u2"; u2.privateProfile = true;
  fs.writeFileSync(dataFile, JSON.stringify({ users: { u1, u2 }, clubs: {}, modLog: [], games, nextGameId: 20, nextPublicUserId: 3 }));
  const srv = await startServer({ dataFile, env: { PUBLIC_URL: "https://site.test/" } });
  try {
    const get = (p, h = {}) => fetch(`http://127.0.0.1:${srv.port}${p}`, { headers: h }), bot = { "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" };
    const page = await (await get("/game/7", bot)).text();
    assert.match(page, /og:title" content="ann cleared Beginner in 3\.50s"/); assert.match(page, /og:type" content="video\.other"/); assert.match(page, /og:video" content="https:\/\/site\.test\/preview\/7\.mp4"/); assert.ok(page.length < 3000);
    const via = (host) => new Promise((ok, no) => require("http").get({ port: srv.port, host: "127.0.0.1", path: "/game/7", headers: { ...bot, host } }, (r) => { let s = ""; r.on("data", (d) => (s += d)); r.on("end", () => ok(s)); }).on("error", no));
    assert.match(await via("bvforge.online"), /og:video" content="https:\/\/bvforge\.online\/preview\/7\.mp4"/); assert.match(await via("evil.test"), /og:video" content="https:\/\/site\.test\//);
    assert.match(await (await get("/game/7", { "user-agent": "Mozilla/5.0 Chrome/140" })).text(), /id="board"/, "people get the game");
    const v = await get("/preview/7.mp4"), all = Buffer.from(await v.arrayBuffer()); assert.equal(v.headers.get("content-type"), "video/mp4"); assert.equal(v.headers.get("cross-origin-resource-policy"), "cross-origin");
    const part = await get("/preview/7.mp4", { range: "bytes=10-19" }); assert.equal(part.status, 206); assert.equal(part.headers.get("content-range"), `bytes 10-19/${all.length}`); assert.deepEqual(Buffer.from(await part.arrayBuffer()), all.subarray(10, 20));
    assert.equal((await get("/preview/7.mp4", { range: `bytes=${all.length}-` })).status, 416); assert.equal(Buffer.from(await (await get("/preview/7.mp4", { range: "bytes=-5" })).arrayBuffer()).length, 5);
    assert.equal((await get("/preview/7.png")).status, 200); assert.equal((await get("/assets/preview.png")).status, 200);
    const daily = await (await get("/game/8", bot)).text(); assert.doesNotMatch(daily, /og:video/); assert.match(daily, /stays hidden/); assert.equal((await get("/preview/8.mp4")).status, 404); assert.equal((await get("/preview/8.png")).status, 404);
    const shy = await (await get("/game/9", bot)).text(); assert.match(shy, /A player cleared/); assert.doesNotMatch(shy, /shy|<script>x/);
    assert.equal((await get("/preview/999.mp4")).status, 404); assert.match(await (await get("/game/999", bot)).text(), /id="board"/); assert.equal((await get("/preview/..%2f7.mp4")).status, 404);
  } finally { await srv.stop(); }
});
test("names are checked for hidden slurs, normal ones pass", () => {
  const hide = Words.makeFilter(["zonk"]), slur = Words.DEFAULTS[0];
  for (const n of [slur, `xx${slur}xx`, `the_${slur}_1`, slur.replace("i", "1"), "zonk_99", "Mr zonk"]) assert.ok(Words.badName(n, hide), n);
  for (const n of ["X_x", "Snigger".slice(1, 4), "player_1", "Nigel", "Nigeria", "spicy", "Scunthorpe", "mine 50-50", "raccoon", "fagus", "Bonzo", "skyscraper"]) assert.ok(!Words.badName(n, hide), n);
});
