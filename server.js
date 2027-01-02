"use strict";
// BVForge 4: a static site. Lessons, practice and progress all run in the browser; progress stays on the device.
// The accounts and results of earlier versions are still in the database, which this server does not touch.
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8" };
const HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'" };

function handle(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  let route = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (route === "/play/google992d1737a67504a2.html") route = "/google992d1737a67504a2.html";
  if (route === "/") route = "/index.html";
  const file = route === "/google992d1737a67504a2.html" ? path.join(__dirname, route) : path.join(ROOT, path.normalize(route));
  const type = TYPES[path.extname(file)];
  fs.readFile(file, (error, body) => {
    // addresses from the old site lead to the front page
    if (error || !type || (!file.startsWith(ROOT + path.sep) && !route.startsWith("/google"))) { res.writeHead(302, { location: "/" }); return res.end(); }
    res.writeHead(200, { ...HEADERS, "content-type": type, "cache-control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
  });
}
const server = http.createServer((req, res) => {
  try { handle(req, res); } catch { res.writeHead(400); res.end("Bad request"); }
});
if (require.main === module) server.listen(process.env.PORT || 3000, () => console.log("BVForge listening"));
module.exports = server;
