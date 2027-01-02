"use strict";
// Short, quiet clicks made with Web Audio, so there is no delay; the win and lose sounds are files.
const Sound = (() => {
  let ctx, on = true;
  const files = {};
  try { on = localStorage.getItem("bvforge.sound") !== "off"; } catch {}
  function wake() {
    try {
      if (!ctx) {
        ctx = new AudioContext();
        for (const k of ["win", "lose"]) fetch(`/sounds/${k}.mp3`).then((r) => r.arrayBuffer()).then((d) => ctx.decodeAudioData(d)).then((d) => (files[k] = d)).catch(() => {});
      }
      if (ctx.state === "suspended") ctx.resume();
    } catch {}
  }
  addEventListener("pointerdown", wake, true); addEventListener("keydown", wake, true);

  function tone(f, to, ms, v, at = 0) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + ms / 1000 + 0.02);
  }
  function file(k) {
    if (!files[k]) return;
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = files[k]; g.gain.value = 0.5; s.connect(g).connect(ctx.destination); s.start();
  }
  // pressing a button, and letting go on a covered square: these do not wait for the server
  const press = () => on && ctx && tone(210, 150, 28, 0.07);
  const tap = () => on && ctx && tone(430, 250, 60, 0.16);
  // a: one action as the server reported it; state: "won", "lost" or "playing"
  function play(a, state, tapped) {
    if (!on || !ctx) return;
    if (state === "won") return file("win");
    if (state === "lost") return file("lose");
    if (a.a === "f") return a.on ? tone(520, 880, 60, 0.12) : tone(700, 380, 60, 0.1);
    if (!a.c?.length) return;
    if (!tapped) tap();
    // a big opening gets a few lighter ticks as it spreads
    for (let i = 1; i < Math.min(4, 1 + Math.floor(a.c.length / 10)); i++) tone(430 + i * 70, 280, 45, 0.09, i * 0.05);
  }
  function toggle() {
    on = !on;
    try { localStorage.setItem("bvforge.sound", on ? "on" : "off"); } catch {}
    return on;
  }
  return { play, press, tap, toggle, get on() { return on; } };
})();
