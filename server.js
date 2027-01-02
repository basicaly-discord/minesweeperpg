"use strict";
// BVForge: Minesweeper, a leaderboard, profiles and replays.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const Store = require("./lib/store");
const App = require("./lib/app");
const { Pool } = require("./lib/pool");
const { Watch } = require("./lib/watch");
const { LEVELS } = require("./lib/game");

const ROOT = path.join(__dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".ttf": "font/ttf" };
const HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'" };

function serve(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  let route = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const google = route === "/play/google992d1737a67504a2.html" || route === "/google992d1737a67504a2.html";
  if (route === "/") route = "/index.html";
  const file = google ? path.join(__dirname, "google992d1737a67504a2.html") : path.join(ROOT, path.normalize(route));
  const type = TYPES[path.extname(file)];
  fs.readFile(file, (error, body) => {
    if (error || !type || (!google && !file.startsWith(ROOT + path.sep))) { res.writeHead(302, { location: "/" }); return res.end(); }
    res.writeHead(200, { ...HEADERS, "content-type": type, "cache-control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
  });
}

async function start(env, port) {
  // loading before listening: a server that cannot read its accounts must not go live
  const pool = new Pool(LEVELS), watch = new Watch();
  const app = await App.create(Store.open(env), { secret: String(env.IP_HASH_SECRET || ""), pool, check: (round) => watch.check(round), judge: (round) => watch.judge(round) });
  const server = http.createServer((req, res) => { try { serve(req, res); } catch { res.writeHead(400); res.end("Bad request"); } });
  server.on("close", () => { pool.stop(); watch.stop(); });
  const sockets = new WebSocketServer({ server, maxPayload: 32 * 1024 });
  const perNetwork = new Map();
  const behindProxy = env.RENDER === "true" || env.TRUST_PROXY === "true";
  sockets.on("connection", (ws, req) => {
    const origin = req.headers.origin;
    if (origin) { let host = ""; try { host = new URL(origin).host; } catch {} if (host !== req.headers.host) return ws.close(1008, "Origin not allowed"); }
    // behind Render's proxy the last forwarded address is the one the proxy saw; earlier ones can be forged
    const ip = (behindProxy && String(req.headers["x-forwarded-for"] || "").split(",").pop().trim()) || req.socket.remoteAddress || "unknown";
    const count = (perNetwork.get(ip) || 0) + 1;
    if (count > 12) return ws.close(1008, "Too many connections");
    perNetwork.set(ip, count);
    ws.on("error", () => {});
    const conn = { ip, user: null, game: null, push: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
    ws.on("close", () => { app.leave(conn); const left = perNetwork.get(ip) - 1; left ? perNetwork.set(ip, left) : perNetwork.delete(ip); });
    let tokens = 200, last = Date.now(), queue = Promise.resolve();
    ws.on("message", (raw) => {
      const now = Date.now(); tokens = Math.min(200, tokens + (now - last) / 25); last = now;
      if (--tokens < 0) return ws.close(1008, "Rate limit");
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m.t !== "string") return;
      // one message at a time for each player, in the order they were sent
      queue = queue.then(async () => { const reply = await app.handle(conn, m); if (reply && ws.readyState === 1) ws.send(JSON.stringify(reply)); })
        .catch((e) => { console.error("message failed:", m.t, e.message); if (ws.readyState === 1) ws.send(JSON.stringify({ t: "error", text: "That did not work. Try again." })); });
    });
  });
  await new Promise((done) => server.listen(port, done));
  return server;
}
if (require.main === module) start(process.env, process.env.PORT || 3000).then(() => console.log("BVForge listening"), (e) => { console.error("could not start:", e.message); process.exit(1); });
module.exports = { start };
