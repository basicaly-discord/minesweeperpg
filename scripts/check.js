#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");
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
check("Solo/Daily results are saved as replays", /function finishSolo\([\s\S]*?gameId: g\.gameId[\s\S]*?publishReplay\(u, replay\)/.test(server));
check("Dungeon replays retain floor tapes", /function endRun\([\s\S]*?floors[\s\S]*?publishReplay\(u, replay\)/.test(server));
check("Duel results are saved for both players", /mode: "Duel · " \+ duel\.mode[\s\S]*?player\.replays = \[replay/.test(server));
check("fresh replay links resolve from account history", /let replay = \(u\.replays \|\| \[\]\)\.find\(\(r\) => Number\(r\.gameId\) === Number\(id\)\) \|\| db\.games\[id\]/.test(server));
check("replay history retains 50 games", /slice\(0, 50\)/.test(server));
check("replay speed and floor controls exist", html.includes("replay-speed") && html.includes("replay-floor"));
check("personal replay rows offer direct run links", html.includes('data-game="' + "$" + "{r.gameId}"));
check("first-game tutorial exists", html.includes("function renderRunTutorial") && html.includes("ms_tutorial_done"));
check("keyboard controls exist", html.includes('e.key.toLowerCase()==="f"') && html.includes('e.key.toLowerCase()==="c"'));
check("board accessibility labels exist", html.includes('role","grid"') && html.includes("aria-activedescendant"));
check("WebSocket reconnect backoff is bounded", html.includes("function scheduleReconnect") && html.includes("Math.min(15000"));
check("mobile and focus styling exists", html.includes("@media(max-width:600px)") && html.includes(":focus-visible"));
check("visible game mode selector has a working Start game button", html.includes('id="mode-start"') && html.includes('$("mode-start").addEventListener("click"'));
check("Start game launches the selected standard mode", html.includes("newSolo(selected)") && html.includes('$("mode").value'));

const publicProfile = html.slice(html.indexOf("function showPlayerWindow"), html.indexOf('addEventListener("popstate"'));
const ownProfile = html.slice(html.indexOf('} else if (tab === "profile" && viewed)'), html.indexOf('} else if (tab === "quests")'));
const restoredProfileDetails = ["Duels lost", "Current streak", "Best streak", "Deepest floor", "Achievements", "Trophies", "Gear score", "Profile ID:", "Joined:"];
check("public and personal profiles retain their full profile details", restoredProfileDetails.every((label) => publicProfile.includes(label) && ownProfile.includes(label)));
check("profile header has no decorative 1-2-3-4 number strip", !html.includes("minesweeperNumberMark") && !html.includes("ms-number-mark"));
check("profile IDs remain display-only and player routes remain intact", html.includes("data-who") && html.includes("Profile ID: #"));
check("profile stats respect server privacy values", server.includes("hideStats ? 0 : p.duelsLost") && server.includes("hideStats ? 0 : gearScore(p)"));
check("profile trophy case remains available", publicProfile.includes("profile-trophy-case") && ownProfile.includes("profile-trophy-case"));
check("customization remains visible in compact navigation", !/\$\("style-btn"\)\.hidden\s*=/.test(html));
check("compact navigation is the default for non-admin players", /function isFull\(\) \{ const pref = store\.get\("ms_menu"\); return pref \? pref === "full" : !!me && me\.isAdmin; \}/.test(html));
check("uploaded sprite sheets are embedded and have server fallback routes", html.includes("--bv-tiles-sprite:url(\"data:image/png;base64,") && html.includes("--bv-smileys-sprite:url(\"data:image/png;base64,") && server.includes('"/assets/tiles.png": "tiles.png"') && server.includes('"/assets/smileys.png": "smileys.png"'));
check("standalone sprite PNGs are committed", fs.existsSync("assets/tiles.png") && fs.existsSync("assets/smileys.png"));
check("bitmap glyph pseudo-elements only target numbered cells", !html.includes(".cell.open::after") && html.includes(".cell.open.n1::after"));
check("alternate pixel styles use distinct glyph generation", ["pixelthin","pixelwide","pixelbold","pixelxl"].every(id => html.includes('style==="' + id + '"')));
check("number font options include visual previews", html.includes("number-font-preview") && html.includes("fontPreview(id)"));
check("equipping a number font repaints current board cells", html.includes("applyCosmetics(); if (game) drawGame(); drawStats(); drawPanel();"));
check("replay bitmap URLs use safe single-quoted CSS url syntax", html.includes("mask:`url('data:image/svg+xml") && !html.includes('mask:`url("data:image/svg+xml'));
check("legacy sprite themes are no longer offered or unlocked", !server.includes("winmine20") && !server.includes("winmine98") && !html.includes("sprite-preview"));
check("number palettes show an 1–8 color preview", html.includes('class="number-preview nc-') && html.includes('aria-label="Number color preview"'));
check("Windows 98 palette is available by default", /numColor: new Set\(\["classic", "windows98", "xpclassic", "classicbold"\]\)/.test(server));
check("live board uses classic pixel tiles and replay keeps its board class", html.includes("pixel-board bs-classic") && html.includes('replay-board bs-${me?.boardStyle||"classic"}'));
for (const palette of ["classic", "contrast", "muted", "ocean", "warm", "windows98", "xpclassic", "classicbold"]) {
  check(palette + " palette defines all eight number colors", [1,2,3,4,5,6,7,8].every((n) => html.includes(".nc-" + palette + " .n" + n)));
}
check("obsolete duplicate README is removed", !fs.existsSync("README.txt"));
check("duplicate quality workflow is removed", !fs.existsSync(".github/workflows/quality.yml"));

const officialNumberColors = ["#0000ff", "#008000", "#ff0000", "#000080", "#800000", "#008080", "#000000", "#808080"];
check("Windows 98 palette matches classic Minesweeper colors 1–8", officialNumberColors.every((color, i) => html.includes(".nc-windows98 .n" + (i + 1) + "{color:" + color + "}")));
check("default Classic palette matches classic Minesweeper colors 1–8", officialNumberColors.every((color, i) => html.includes(".nc-classic .n" + (i + 1) + "{color:" + color + "}")));
check("mobile navigation uses a compact three-column menu", html.includes("grid-template-columns:repeat(3,minmax(0,1fr))"));
check("app background is flat, without decorative gradient", !html.includes("linear-gradient(160deg"));
check("Windows title bar uses a plain classic navy fill", html.includes("background:#0a246a;"));
check("window surface has no decorative gradient overlay", !html.includes(".win{background-image:linear-gradient"));
check("buttons do not lift on hover", !html.includes("translateY(-1px)"));
check("buttons do not add hover drop shadows", !html.includes("box-shadow:0 2px 3px"));
check("buttons have no decorative transition animation", !html.includes("transition:transform .08s"));
check("buttons do not scale on press", !html.includes("scale(.97)"));
check("buttons do not shift on press", !html.includes("translateY(1px)"));
process.stdout.write("\n" + passed + " BVForge preflight checks passed.\n");

check("live board uses uploaded pixel-art sprites", html.includes("pixel-board bs-classic") && html.includes("--bv-tiles-sprite:url(\"data:image/png;base64,") && html.includes("#board .cell.open.n1"));

check("smiley states use the uploaded four-frame sprite sheet", html.includes("--bv-smileys-sprite:url(\"data:image/png;base64,") && ["face-normal","face-surprised","face-lost","face-won"].every(k => html.includes("#smiley."+k)));
check("only the classic board style is offered", (server.match(/const BOARD_STYLES = \{[\s\S]*?\n\};/)||[""])[0].includes("classic:") && !/\n\s*(flat|checker|rounded|slate|blueprint):/.test((server.match(/const BOARD_STYLES = \{[\s\S]*?\n\};/)||[""])[0]));
check("board-style selection is pinned to the classic board", html.includes('board.className = `pixel-board bs-classic'));
check("footer and package versions remain synchronized", footerVersion === pkg.version);
