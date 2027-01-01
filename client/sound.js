"use strict";
// Sounds are made here with Web Audio, so a click has no delay. Only the win and lose jingles are files (assets/sounds).
const Sound = (() => {
  const EVENTS = { press: "Open a square", cascade: "Big opening", chord: "Chord", flag: "Place flag", unflag: "Remove flag", boom: "Explosion", win: "Win", lose: "Lose", pb: "New personal best", start: "New game", count: "Duel countdown", go: "Duel start", found: "Tool or stone found", notice: "Gift or announcement" };
  const PACKS = { click: "Click", soft: "Soft pop", keys: "Mechanical keys", wood: "Wood blocks", glass: "Glass", arcade: "Arcade", stone: "Stone and gravel" };
  const files = {};
  let ctx, out, saved = {};
  try { saved = JSON.parse(store.get("ms_sound") || "{}") || {}; } catch {}
  const cfg = { pack: PACKS[saved.pack] ? saved.pack : "click", volume: Number.isFinite(saved.volume) ? saved.volume : 50, each: saved.each && typeof saved.each === "object" ? saved.each : {} };
  const save = () => store.set("ms_sound", JSON.stringify(cfg));
  function wake() {
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        // the limiter keeps fast clicking and explosions from clipping
        const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 8;
        out = ctx.createGain(); out.connect(limit).connect(ctx.destination);
        for (const k of ["win", "lose"]) fetch(`/assets/sounds/${k}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((d) => ctx.decodeAudioData(d)).then((d) => { files[k] = d; }).catch(() => {});
      }
      if (ctx.state === "suspended") ctx.resume();
    } catch {}
  }
  addEventListener("pointerdown", wake, true); addEventListener("keydown", wake, true);

  const envelope = (v, t, ms, attack = 0.002) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + ms / 1000); return g; };
  function tone(bus, { f, to, ms = 80, type = "sine", v = 0.3, at = 0, attack }) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = envelope(v, t, ms, attack);
    o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
    o.connect(g).connect(bus); o.start(t); o.stop(t + ms / 1000 + 0.05);
  }
  let hissBuffer;
  function hiss(bus, { f = 2000, to, q = 1, ms = 40, type = "bandpass", v = 0.3, at = 0, attack }) {
    if (!hissBuffer) { hissBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = hissBuffer.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const t = ctx.currentTime + at, s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = envelope(v, t, ms, attack);
    s.buffer = hissBuffer; b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f, t); if (to) b.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
    s.connect(b).connect(g).connect(bus); s.start(t, Math.random()); s.stop(t + ms / 1000 + 0.05);
  }
  // one short hit per pack; p shifts the pitch and v the loudness
  const HIT = {
    click: (b, p, v, at) => { hiss(b, { f: 2300 * p, q: 1.1, ms: 13, v: 0.85 * v, at, attack: 0.001 }); tone(b, { f: 1250 * p, to: 700 * p, ms: 16, v: 0.2 * v, at, attack: 0.001 }); },
    soft: (b, p, v, at) => { tone(b, { f: 420 * p, to: 260 * p, ms: 70, v: 0.42 * v, at }); hiss(b, { f: 1800, ms: 14, v: 0.12 * v, at }); },
    keys: (b, p, v, at) => { hiss(b, { f: 3600 * p, q: 2.5, ms: 16, v: 0.55 * v, at }); tone(b, { f: 190 * p, to: 120 * p, ms: 38, type: "triangle", v: 0.34 * v, at }); hiss(b, { f: 5200 * p, q: 3, ms: 10, v: 0.22 * v, at: at + 0.045 }); },
    wood: (b, p, v, at) => { tone(b, { f: 760 * p, to: 640 * p, ms: 55, v: 0.4 * v, at }); tone(b, { f: 1910 * p, ms: 24, v: 0.14 * v, at }); hiss(b, { f: 1200, ms: 10, v: 0.2 * v, at }); },
    glass: (b, p, v, at) => { tone(b, { f: 1318 * p, ms: 230, v: 0.2 * v, at }); tone(b, { f: 3520 * p, ms: 110, v: 0.07 * v, at }); hiss(b, { f: 7000, type: "highpass", ms: 8, v: 0.08 * v, at }); },
    arcade: (b, p, v, at) => tone(b, { f: 520 * p, to: 780 * p, ms: 55, type: "square", v: 0.13 * v, at }),
    stone: (b, p, v, at) => { hiss(b, { f: 900 * p, to: 420 * p, q: 0.8, ms: 65, v: 0.6 * v, at }); hiss(b, { f: 2600 * p, q: 4, ms: 22, v: 0.25 * v, at: at + 0.018 }); tone(b, { f: 130 * p, to: 80, ms: 50, v: 0.3 * v, at }); },
  };
  const SCALE = [1, 1.125, 1.25, 1.5, 1.667, 2];
  // moves stay well under the explosion, or a fast game gets tiring
  const MIX = { press: 0.42, cascade: 0.42, chord: 0.42, flag: 0.42, unflag: 0.36, start: 0.5, boom: 0.8 };
  // false when the file has not loaded, so the caller can play something else
  function jingle(bus, k, at) {
    if (!files[k]) return false;
    const s = ctx.createBufferSource(); s.buffer = files[k]; s.connect(bus); s.start(ctx.currentTime + at); return true;
  }
  const MAKE = {
    press: (b, hit) => hit(b, 0.98 + Math.random() * 0.04, 1, 0),
    // one light tick for each wave of the opening
    cascade: (b, hit, size = 12) => { const n = Math.min(4, 1 + Math.floor(size / 12)); for (let i = 0; i < n; i++) hit(b, 1.06, 0.6 - i * 0.1, 0.05 + i * 0.055); },
    chord: (b, hit) => { hit(b, 0.84, 0.85, 0); hit(b, 1.26, 0.8, 0.035); },
    flag: (b, hit) => { hit(b, 1.3, 0.9, 0); },
    unflag: (b, hit) => hit(b, 0.7, 0.6, 0),
    boom: (b) => {
      hiss(b, { f: 5000, type: "lowpass", ms: 60, v: 0.9 }); hiss(b, { f: 1400, to: 60, type: "lowpass", q: 0.6, ms: 480, v: 1 });
      tone(b, { f: 120, to: 32, ms: 380, v: 0.95 });
      for (let i = 0; i < 4; i++) hiss(b, { f: 500 + Math.random() * 2000, q: 5, ms: 30, v: 0.12, at: 0.1 + Math.random() * 0.25 });
    },
    lose: (b) => jingle(b, "lose", 0.25),
    win: (b) => jingle(b, "win", 0) || [523, 659, 784, 1047].forEach((f, i) => tone(b, { f, ms: 260, type: "triangle", v: 0.26, at: i * 0.085 })),
    pb: (b) => [1047, 1319, 1568, 2093].forEach((f, i) => tone(b, { f, ms: 340, type: "triangle", v: 0.18, at: i * 0.07 })),
    start: (b, hit) => { hit(b, 0.8, 0.5, 0); hit(b, 1.2, 0.5, 0.07); },
    count: (b) => tone(b, { f: 440, ms: 130, type: "triangle", v: 0.35 }),
    go: (b) => tone(b, { f: 880, ms: 420, type: "triangle", v: 0.4 }),
    found: (b) => [784, 988, 1175, 1568].forEach((f, i) => tone(b, { f, ms: 420, v: 0.17, at: i * 0.06 })),
    notice: (b) => { tone(b, { f: 660, ms: 180, v: 0.25 }); tone(b, { f: 880, ms: 260, v: 0.22, at: 0.11 }); },
  };
  const level = (k) => (Number.isFinite(cfg.each[k]) ? cfg.each[k] : 100);
  function play(name, detail, force) {
    if (!ctx || (!force && binds.sfx !== "on") || !MAKE[name]) return;
    const v = (cfg.volume / 100) * (level(name) / 100); if (v <= 0) return;
    const bus = ctx.createGain(); bus.gain.value = v * v * 1.6 * (MIX[name] || 1); bus.connect(out);
    MAKE[name](bus, HIT[cfg.pack], detail);
    setTimeout(() => bus.disconnect(), 2500);
  }
  return { EVENTS, PACKS, cfg, save, play, level, test(name) { wake(); play(name, 40, true); } };
})();
