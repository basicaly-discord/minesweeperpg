#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");
const replayJs = fs.readFileSync("client/replay.js", "utf8");
new vm.Script(replayJs); new vm.Script(fs.readFileSync("client/history.js", "utf8"));
const server = fs.readFileSync("server.js", "utf8");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).filter((s) => s.trim());
let passed = 0;
function check(label, ok) { assert.ok(ok, label); passed++; process.stdout.write("✓ " + label + "\n"); }
new vm.Script(server, { filename: "server.js" });
check("server.js parses", true);
check("frontend inline script exists", scripts.length > 0);
scripts.forEach((source, i) => new vm.Script(source, { filename: "index.inline." + i + ".js" }));
check("all inline frontend scripts parse", true);
const footerVersion = html.match(/BVForge v([0-9]+\.[0-9]+\.[0-9]+)/)?.[1];
check("visible footer version exists", Boolean(footerVersion));
check("app and package versions match", footerVersion === pkg.version);
check("persistent run ID sequence", /async function reserveGameId\([\s\S]*?INCR[\s\S]*?ms:game_seq/.test(server));
check("Solo reserves its ID at creation", /async solo\(u, msg\)[\s\S]*?g\.gameId = await reserveGameId\(\)/.test(server));
check("Daily reserves its ID at creation", /async daily\(u\)[\s\S]*?g\.gameId = await reserveGameId\(\)/.test(server));
check("Dungeon reserves its ID at creation", /async dungeon\(u, msg\)[\s\S]*?gameId: await reserveGameId\(\)/.test(server));
check("Duel allocates a unique ID per player", /const ids = await Promise\.all\(\[reserveGameId\(\), reserveGameId\(\)\]\)/.test(server));
check("game snapshots carry run IDs", /t: "game", partial, gameId: g\.gameId \|\| run\?\.gameId/.test(server));
check("direct run URL disables default-board race", /route\[1\]==="game"[\s\S]*?needBoard=false; send\("game_get"/.test(html));
check("started runs update the URL", /history\.pushState\(\{ run: true \}, "", "\/game\/" \+ m\.gameId\)/.test(html));
check("Solo/Daily results are saved as replays", /function saveRun\([\s\S]*?publishReplay\(u, replay\)/.test(server));
check("Dungeon replays retain floor tapes", /function endRun\([\s\S]*?floors[\s\S]*?publishReplay\(u, replay\)/.test(server));
check("Duel results are saved for both players", /mode: "Duel · " \+ duel\.mode[\s\S]*?keepReplay\(player, replay\)/.test(server));
check("replay links resolve from account or replay store", /async function findReplay\(/.test(server));
check("replay history retains 50 games", /slice\(0, 50\)/.test(server));
check("replay speed, scrubbing and floor controls exist", ["replay-speed", "replay-floor", "replay-range"].every((id) => replayJs.includes(id)));
check("personal replay rows offer direct run links", html.includes('data-game="' + "$" + "{r.gameId}"));
check("first-game tutorial exists", html.includes("function renderRunTutorial") && html.includes("ms_tutorial_done"));
check("keyboard controls exist", ["open", "flag", "chord", "up", "down", "left", "right"].every((a) => new RegExp(`\\b${a}: \\["`).test(fs.readFileSync("client/keys.js", "utf8"))));
check("board accessibility labels exist", html.includes('role","grid"') && html.includes("aria-activedescendant"));
check("WebSocket reconnect backoff is bounded", html.includes("function scheduleReconnect") && html.includes("Math.min(15000"));
check("mobile and focus styling exists", html.includes("@media(max-width:600px)") && html.includes(":focus-visible"));
check("visible game mode selector has a working Start game button", html.includes('id="mode-start"') && html.includes('$("mode-start").addEventListener("click"'));
check("Start game launches the selected standard mode", html.includes("newSolo(selected)") && html.includes('$("mode").value'));

const profileView = html.slice(html.indexOf('} else if (tab === "profile" && viewed)'), html.indexOf('} else if (tab === "quests")'));
const restoredProfileDetails = ["Duels lost", "Current streak", "Best streak", "Deepest floor", "Achievements", "Trophies", "Gear score", "Profile ID:", "Joined:"];
check("public and personal profiles retain their full profile details", restoredProfileDetails.every((label) => profileView.includes(label)));
check("profile header has no decorative 1-2-3-4 number strip", !html.includes("minesweeperNumberMark") && !html.includes("ms-number-mark"));
check("profile IDs remain display-only and player routes remain intact", html.includes("data-who") && html.includes("Profile ID: #"));
check("profile stats respect server privacy values", server.includes("hideStats ? 0 : p.duelsLost") && server.includes("hideStats ? 0 : gearScore(p)"));
check("profile trophy case remains available", profileView.includes("profile-trophy-case"));
check("customization remains visible in compact navigation", !/\$\("style-btn"\)\.hidden\s*=/.test(html));
check("compact navigation is the default for non-admin players", /function isFull\(\) \{ const pref = store\.get\("ms_menu"\); return pref \? pref === "full" : !!me && me\.isAdmin; \}/.test(html));
check("standalone sprite PNGs are committed", fs.existsSync("assets/tiles.png") && fs.existsSync("assets/smileys.png"));
check("legacy sprite themes are no longer offered or unlocked", !server.includes("winmine20") && !server.includes("winmine98") && !html.includes("sprite-preview"));
check("obsolete duplicate README is removed", !fs.existsSync("README.txt"));
check("duplicate quality workflow is removed", !fs.existsSync(".github/workflows/quality.yml"));

check("mobile navigation uses a compact three-column menu", html.includes("grid-template-columns:repeat(3,minmax(0,1fr))"));
check("app background is flat, without decorative gradient", !html.includes("linear-gradient(160deg"));
check("window surface has no decorative gradient overlay", !html.includes(".win{background-image:linear-gradient"));
check("buttons do not lift on hover", !html.includes("translateY(-1px)"));
check("buttons do not add hover drop shadows", !html.includes("box-shadow:0 2px 3px"));
check("buttons have no decorative transition animation", !html.includes("transition:transform .08s"));
check("buttons do not scale on press", !html.includes("scale(.97)"));
check("buttons do not shift on press", !html.includes("translateY(1px)"));


check("footer and package versions remain synchronized", footerVersion === pkg.version);

const { THEMES, SPRITE_NUMBERS, themeVars } = require("../themes");
check("board numbers, flag and mine come from one tile sheet", html.includes("--tiles:url(") && html.includes("mask:var(--tiles)"));
check("smiley has all four states", ["face-surprised", "face-lost", "face-won"].every((c) => html.includes("#smiley." + c)));
check("every theme defines eight number colours", Object.keys(THEMES).every((id) => [1,2,3,4,5,6,7,8].every((n) => themeVars(id)["n" + n])));
check("Classic keeps the sprite's own number colours", SPRITE_NUMBERS.every((c, i) => themeVars("classic")["n" + (i + 1)] === c));
check("the settings page has its own address", server.includes('"/settings"') && html.includes('settings:"/settings"'));
check("every number style has artwork", Object.keys(require("../themes").NUM_STYLES).every((id) => id === "classic" || Object.hasOwn(require("../client/numbers").STYLES, id)));
check("table buttons never break into single letters", /td button[^{]*\{[^}]*white-space:nowrap/.test(html));
process.stdout.write("\n" + passed + " BVForge preflight checks passed.\n");
