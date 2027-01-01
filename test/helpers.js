"use strict";
// Shared helpers for the BVForge tests: start the real server as a child process, talk to it over a real
// WebSocket, or load server.js into a sandbox to call its functions directly.
const fs = require("fs"), os = require("os"), path = require("path"), vm = require("vm");
const { spawn } = require("child_process");
const { createRequire } = require("module");
const WebSocket = require("ws");

const ROOT = path.join(__dirname, "..");
const SERVER_FILE = process.env.BVFORGE_SERVER || path.join(ROOT, "server.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), "bvforge-" + name + "-"));

/* ---------- a real server process ---------- */
async function startServer({ env = {}, dataFile } = {}) {
  const dir = tmpDir("srv");
  dataFile ||= path.join(dir, "data.json");
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [SERVER_FILE], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, PORT: String(port), DATA_FILE: dataFile, IP_HASH_SECRET: "test-ip-secret", TRUST_PROXY: "true", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  for (let i = 0; i < 100 && !/BVForge on/.test(log); i++) { if (child.exitCode !== null) break; await sleep(50); }
  if (!/BVForge on/.test(log)) throw new Error("server did not start:\n" + log);
  return {
    port, dataFile, child, exited, log: () => log,
    async stop(signal = "SIGTERM") { if (child.exitCode === null) child.kill(signal); return exited; },
  };
}

/* ---------- a WebSocket test client ---------- */
function connect(port, ip = "10.0.0." + (1 + Math.floor(Math.random() * 250))) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket("ws://127.0.0.1:" + port, { headers: { "x-forwarded-for": ip } });
    const inbox = []; let cursor = 0, closed = null;
    ws.on("message", (raw) => { try { inbox.push(JSON.parse(raw)); } catch {} });
    ws.on("close", (code) => { closed = code; });
    ws.on("error", reject);
    ws.on("open", () => resolve({
      ws, ip, inbox,
      get closeCode() { return closed; },
      send: (msg) => ws.send(JSON.stringify(msg)),
      sendRaw: (data, opts) => ws.send(data, opts),
      // wait for the next message (after the last one consumed) matching a type or predicate
      async next(match, ms = 3000) {
        const test = typeof match === "string" ? (m) => m.t === match : match;
        const end = Date.now() + ms;
        for (;;) {
          while (cursor < inbox.length) { const m = inbox[cursor++]; if (test(m)) return m; }
          if (Date.now() > end) return null;
          await sleep(10);
        }
      },
      skip() { cursor = inbox.length; },
      async closedWithin(ms = 2000) { const end = Date.now() + ms; while (closed === null && Date.now() < end) await sleep(20); return closed; },
      close() { try { ws.close(); } catch {} },
    }));
  });
}

let ipCounter = 0;
const freshIp = () => "10.9." + Math.floor(++ipCounter / 250) + "." + (ipCounter % 250 + 1);

async function register(port, name, pass = "secret123", ip = freshIp()) {
  const c = await connect(port, ip);
  c.send({ t: "register", name, pass });
  const auth = await c.next((m) => m.t === "auth" || m.t === "toast");
  if (!auth || auth.t !== "auth") { c.close(); throw new Error("register failed for " + name + ": " + JSON.stringify(auth)); }
  const me = await c.next("me");
  return { c, token: auth.token, me, ip, name };
}
async function login(port, name, pass = "secret123", ip = freshIp()) {
  const c = await connect(port, ip);
  c.send({ t: "login", name, pass });
  const r = await c.next((m) => m.t === "auth" || m.t === "toast" || m.t === "banned");
  return { c, r, token: r?.token, ip };
}

/* ---------- server.js inside a sandbox ---------- */
function loadServer(env = {}, fakeFetch = null) {
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    const src = fs.readFileSync(SERVER_FILE, "utf8").replace(/loadDB\(\)\.then[\s\S]*$/, "");
    const names = "db,loadDB,handlers,sockets,games,runs,dirty,flush,pendingWrites,pendingReplays,floorGame,floorCleared,startDuel,sendDuel,endDuel,duels,invalidateDungeonLeaderboard,Room,grantOwner,adminRank, ensureBoard,newUser,userById,dailyBoard,dayId,makeGame,finishSolo,publishReplay,profile,leaderboard,touch,bucket,authBlocked,authFailed,dailyReplayLocked,ROOMS,MODES,THEMES,SHOP,ACH,redisPipe,findReplay,publishReplay,replayCache,sweep,invites,sendMe,NUM_STYLES,migrate".split(",");
    const exposed = names.map((n) => `${n}: typeof ${n} === "undefined" ? undefined : ${n}`).join(",");
    const fakeProcess = Object.create(process); fakeProcess.on = () => fakeProcess; // keep signal/crash handlers out of the test runner
    const timers = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
    const noInterval = () => ({ unref() {} });
    const script = new vm.Script(`(function (require, __dirname, process, setInterval, setTimeout, Buffer, URL, structuredClone, AbortSignal, fetch, console) {${src}\n;return { ${exposed} };})`, { filename: SERVER_FILE });
    const factory = script.runInThisContext();
    return factory(createRequire(SERVER_FILE), ROOT, fakeProcess, noInterval, timers, Buffer, URL, structuredClone, AbortSignal, fakeFetch || fetch, console);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

// a fake connected player for sandbox tests
function addPlayer(S, name = "tester") {
  const u = S.newUser(name, "secret123"); S.db.users[u.id] = u;
  const out = [];
  S.sockets.set(u.id, { readyState: 1, send: (m) => out.push(JSON.parse(m)), close() {} });
  return { u, out };
}

module.exports = { ROOT, sleep, tmpDir, startServer, connect, register, login, freshIp, loadServer, addPlayer };
