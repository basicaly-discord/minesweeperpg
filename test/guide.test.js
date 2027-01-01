"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { loadServer, addPlayer } = require("./helpers");
test("the guide answers with real numbers", () => {
  const S = loadServer(), { u, sent } = addPlayer(S); let out;
  S.handlers.guide(u);
  const Guide = require("../lib/guide"), Tools = require("../lib/tools"), ECON = require("../lib/economy");
  out = Guide({ ECON, Tools, ACH: [], SHOP: {}, GEAR: {}, CRAFT: {}, WARES: {}, QUESTS: [], RANKS: [[0, "Bronze"]], THEMES: {}, goldFor: () => 1, prize: () => ({ gold: 1, gems: 1 }) });
  const text = JSON.stringify(out); assert.ok(!/undefined|NaN|\[object/.test(text)); assert.match(text, /Legendary 0\.5%/); assert.match(text, /How do I get Topaz/); assert.match(text, /What does the Pliers do/);
});
