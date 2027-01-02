"use strict";
// Sounds by Kenney (kenney.nl), CC0. Loaded once, so a click plays without delay.
const Sound = (() => {
  let ctx, on = true;
  const files = {};
  try { on = localStorage.getItem("bvforge.sound") !== "off"; } catch {}
  function wake() {
    try {
      if (!ctx) {
        ctx = new AudioContext();
        for (const k of ["click", "tick", "flag", "unflag", "win", "lose"]) fetch(`/sounds/${k}.mp3`).then((r) => r.arrayBuffer()).then((d) => ctx.decodeAudioData(d)).then((d) => (files[k] = d)).catch(() => {});
      }
      if (ctx.state === "suspended") ctx.resume();
    } catch {}
  }
  addEventListener("pointerdown", wake, true); addEventListener("keydown", wake, true);

  function file(k, volume, at = 0) {
    if (!files[k]) return;
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = files[k]; g.gain.value = volume; s.connect(g).connect(ctx.destination); s.start(ctx.currentTime + at);
  }
  // a: one action as the server reported it; state: "won", "lost" or "playing"
  function play(a, state) {
    if (!on || !ctx) return;
    if (state === "won") return file("win", 0.55);
    if (state === "lost") return file("lose", 0.45);
    if (a.a === "f") return file(a.on ? "flag" : "unflag", 0.35);
    if (!a.c?.length) return;
    file("click", 0.4);
    // a big opening gets a few lighter ticks as it spreads
    for (let i = 1; i < Math.min(4, 1 + Math.floor(a.c.length / 10)); i++) file("tick", 0.2, i * 0.05);
  }
  function toggle() {
    on = !on;
    try { localStorage.setItem("bvforge.sound", on ? "on" : "off"); } catch {}
    return on;
  }
  return { play, toggle, get on() { return on; } };
})();
