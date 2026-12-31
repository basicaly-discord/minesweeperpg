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

const ownProfile = html.slice(html.indexOf('} else if (tab === "profile" && viewed)'), html.indexOf('} else if (tab === "quests")'));
check("profile keeps its details", ["Duels lost", "Current streak", "Best streak", "Deepest floor", "Achievements", "Trophies", "Gear score", "Profile ID:", "Joined:", "profile-trophy-case"].every((label) => ownProfile.includes(label)));
check("profile stats respect server privacy values", server.includes("hideStats ? 0 : p.duelsLost") && server.includes("hideStats ? 0 : gearScore(p)"));
check("compact navigation is the default for non-admin players", /function isFull\(\) \{ const pref = store\.get\("ms_menu"\); return pref \? pref === "full" : !!me && me\.isAdmin; \}/.test(html));

// sprites: what the page embeds must be exactly what is in assets/
for (const [name, file] of [["tiles", "assets/tiles.png"], ["faces", "assets/smileys.png"]]) {
  const png = fs.readFileSync(file);
  check(file + " is a complete PNG", png.subarray(1, 4).toString() === "PNG" && png.subarray(-8, -4).toString() === "IEND");
  check("embedded --" + name + " matches " + file, html.includes("--" + name + ':url("data:image/png;base64,' + png.toString("base64") + '")'));
}

const { THEMES, RETIRED, themeVars, contrast } = require("../themes");
for (const id of Object.keys(THEMES)) {
  const v = themeVars(id);
  const text = [["ink", "win"], ["ink", "field"], ["ink", "zebra"], ["ink", "head"], ["bar-ink", "bar"], ["accent-ink", "accent"]].every(([a, b]) => contrast(v[a], v[b]) >= 4.5);
  // Classic keeps the sprite's original colours, grey 8 included.
  const digits = id === "classic" || [1, 2, 3, 4, 5, 6, 7, 8].every((n) => contrast(v["n" + n], v.open) >= 3);
  check(id + " theme is readable", text && digits);
}
check("retired themes point at themes that exist", Object.values(RETIRED).every((id) => THEMES[id]));
const rewards = [...server.matchAll(/type: "theme", id: "(\w+)"/g)].map((m) => m[1]);
check("every theme reward exists and matches its achievement", rewards.length > 0 && rewards.every((id) => THEMES[id]?.unlock) && Object.values(THEMES).filter((t) => t.unlock).length === rewards.length);
check("every server variable used by the page is provided", Object.keys(themeVars("classic")).every((k) => html.includes("--" + k)));
check("no missing helpers", !html.includes("closeWinPopup") && !server.includes("gold, +\" + bonusGems + \" gems"));

process.stdout.write("\n" + passed + " BVForge preflight checks passed.\n");
