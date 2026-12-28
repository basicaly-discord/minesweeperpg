#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const server = fs.readFileSync("server.js", "utf8");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)]
  .map((match) => match[1])
  .filter((source) => source.trim());

let passed = 0;
function check(label, condition) {
  assert.ok(condition, label);
  passed++;
  process.stdout.write("✓ " + label + "\\n");
}

new vm.Script(server, { filename: "server.js" });
check("server.js parses", true);
check("frontend contains at least one inline script", scripts.length > 0);
scripts.forEach((source, index) => new vm.Script(source, { filename: "index.inline." + index + ".js" }));
check("all inline frontend scripts parse", true);

const footerVersion = html.match(/BVForge v([0-9]+\\.[0-9]+\\.[0-9]+)/)?.[1];
check("visible footer version exists", Boolean(footerVersion));
check("app and package versions match", footerVersion === pkg.version);

check("run ID allocator uses a persistent sequence", /async function reserveGameId\\([\\s\\S]*?INCR[\\s\\S]*?ms:game_seq/.test(server));
check("Solo runs reserve IDs at creation", /async solo\\(u, msg\\)[\\s\\S]*?g\\.gameId = await reserveGameId\\(\\)/.test(server));
check("Daily runs reserve IDs at creation", /async daily\\(u\\)[\\s\\S]*?g\\.gameId = await reserveGameId\\(\\)/.test(server));
check("Dungeon runs reserve IDs at creation", /async dungeon\\(u, msg\\)[\\s\\S]*?gameId: await reserveGameId\\(\\)/.test(server));
check("both Duel players receive distinct run IDs", /const ids = await Promise\\.all\\(\\[reserveGameId\\(\\), reserveGameId\\(\\)\\]\\)/.test(server));
check("game snapshots include run IDs", /t: "game", partial, gameId: g\\.gameId \\|\\| run\\?\\.gameId/.test(server));
check("run URLs are restored before starting the default board", /route\\[1\\]==="game"[\\s\\S]*?needBoard=false; send\\("game_get"/.test(html));
check("client updates the URL after a run starts", /history\\.pushState\\(\\{ run: true \\}, "", "\\/game\\" \\+ m\\.gameId\\)/.test(html));

check("Solo/Daily wins and losses are stored as replays", /function finishSolo\\([\\s\\S]*?gameId: g\\.gameId[\\s\\S]*?publishReplay\\(u, replay\\)/.test(server));
check("Dungeon replay stores floor tapes", /function endRun\\([\\s\\S]*?floors[\\s\\S]*?publishReplay\\(u, replay\\)/.test(server));
check("Duel replay is stored for both players", /mode: "Duel · " \\+ duel\\.mode[\\s\\S]*?player\\.replays = \\[replay/.test(server));
check("own replay history can resolve an immediate run link", /let replay = \\(u\\.replays \\|\\| \\[\\]\\)\\.find\\(\\(r\\) => Number\\(r\\.gameId\\) === Number\\(id\\)\\) \\|\\| db\\.games\\[id\\]/.test(server));
check("replay history retains up to 50 games", /slice\\(0, 50\\)/.test(server));
check("replay viewer has speed and floor controls", html.includes("replay-speed") && html.includes("replay-floor"));
check("personal replay history links by run ID", html.includes('data-game="${r.gameId}"'));
check("new-player tutorial is present", html.includes("function renderRunTutorial") && html.includes("ms_tutorial_done"));
check("keyboard play controls are present", html.includes('e.key.toLowerCase()==="f"') && html.includes('e.key.toLowerCase()==="c"'));
check("board accessibility labels are present", html.includes('role","grid"') && html.includes('aria-activedescendant'));
check("connection retry uses bounded backoff", html.includes("function scheduleReconnect") && html.includes("Math.min(15000"));
check("mobile and focus styling are present", html.includes("@media(max-width:600px)") && html.includes(":focus-visible"));

process.stdout.write("\\n" + passed + " BVForge preflight checks passed.\\n");
