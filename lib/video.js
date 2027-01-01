"use strict";
/* Turns a saved run into an MP4 that chat apps can play, and a PNG for its still frame, without any video library.
   A Minesweeper replay is mostly still, so the video is plain H.264 made of two block types: "unchanged" and "raw
   pixels". Each move only sends the 16x16 blocks it changed. One video frame per move, plus one per clock second. */
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const ART = zlib.inflateSync(fs.readFileSync(path.join(__dirname, "..", "assets", "video-tiles.bin")));
const TILE = { cover: 0, open: 1, flag: 10, mine: 11, boom: 12, wrong: 13 }, KINDS = 14, GLYPHS = "0123456789-:";
const BACK = [192, 192, 192], MAX_SECONDS = 60, HOLD = 2500;

/* ---- pictures as 16x16 blocks ---- */
const clamp = (v) => Math.max(1, Math.min(254, Math.round(v)));
const luma = (r, g, b) => clamp(16 + 0.1826 * r + 0.6142 * g + 0.062 * b);
const blue = (r, g, b) => clamp(128 - 0.1006 * r - 0.3386 * g + 0.4392 * b), red = (r, g, b) => clamp(128 + 0.4392 * r - 0.3989 * g - 0.0403 * b);
// one block: its RGB for the PNG and its 4:2:0 samples for the video
function block(at) {
  const rgb = Buffer.alloc(768), yuv = Buffer.alloc(384);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const p = at(x, y), i = y * 16 + x; rgb[i * 3] = p[0]; rgb[i * 3 + 1] = p[1]; rgb[i * 3 + 2] = p[2]; yuv[i] = luma(...p); }
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const s = [0, 0, 0]; for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) for (let c = 0; c < 3; c++) s[c] += rgb[((y * 2 + dy) * 16 + x * 2 + dx) * 3 + c] / 4;
    yuv[256 + y * 8 + x] = blue(...s); yuv[320 + y * 8 + x] = red(...s);
  }
  return { rgb, yuv };
}
const cut = (start, width, ox, oy) => block((x, y) => { const i = start + ((oy + y) * width + ox + x) * 3; return [ART[i], ART[i + 1], ART[i + 2]]; });
const big = Array.from({ length: KINDS }, (_, k) => [[0, 0], [16, 0], [0, 16], [16, 16]].map(([x, y]) => cut(k * 3072, 32, x, y)));
const small = Array.from({ length: KINDS }, (_, k) => [cut(KINDS * 3072 + k * 768, 16, 0, 0)]);
const digits = [...GLYPHS].map((_, k) => [0, 16].map((y) => cut(KINDS * (3072 + 768) + k * 1536, 16, 0, y)));
const blank = block(() => BACK);

/* ---- the run, step by step ---- */
function steps(r) {
  const frames = (r.frames || []).map((f) => (Array.isArray(f) ? f : [f.at, f.opened || [], f.flags || [], f.boom || []]));
  const size = r.w * r.h, two = size <= 500, per = two ? 2 : 1, art = two ? big : small;
  const cols = Math.max(r.w * per, 8) + 2, rows = r.h * per + 5, left = 1 + Math.floor((cols - 2 - r.w * per) / 2);
  const screen = new Array(cols * rows).fill(blank), open = new Set(), nums = r.nums || [];
  let changed = new Set(screen.keys());
  const put = (i, b) => { if (screen[i] !== b) { screen[i] = b; changed.add(i); } };
  const draw = (c, kind) => { const x = left + (c % r.w) * per, y = 4 + Math.floor(c / r.w) * per; art[kind].forEach((b, k) => put((y + (k >> 1)) * cols + x + (k & 1), b)); };
  const led = (text, x) => [...text].forEach((ch, k) => digits[GLYPHS.indexOf(ch)].forEach((b, y) => put((1 + y) * cols + x + k, b)));
  const clock = (ms) => { const s = Math.min(5999, Math.floor(ms / 1000)); led(`${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, cols - 6); };
  const left3 = (n) => led(n < 0 ? "-" + String(Math.min(99, -n)).padStart(2, "0") : String(Math.min(999, n)).padStart(3, "0"), 1);
  for (let c = 0; c < size; c++) draw(c, TILE.cover);
  left3(r.m); clock(0);
  const total = Math.max(1, Math.round((r.time || 0) * 1000), frames.length ? frames[frames.length - 1][0] : 0), speed = Math.max(1, total / (MAX_SECONDS * 1000));
  const out = [], take = (at) => { const list = [...changed].sort((a, b) => a - b); changed = new Set(); const t = Math.round(at / speed), last = out[out.length - 1]; if (!list.length) return; out.push({ at: last ? Math.max(t, last.at + 16) : 0, blocks: list.map((i) => [i, screen[i]]) }); };
  take(0);
  let flags = new Set(), second = Math.max(1000, 1000 * Math.ceil(speed));
  const tick = second, until = (ms) => { for (; second < ms; second += tick) { clock(second); take(second); } };
  for (const [at, opened, flagged, boom] of frames) {
    until(at);
    for (const c of opened) { open.add(c); draw(c, TILE.open + (nums[c] || 0)); }
    const now = new Set(flagged); for (const c of flags) if (!now.has(c) && !open.has(c)) draw(c, TILE.cover); for (const c of now) if (!flags.has(c)) draw(c, TILE.flag);
    flags = now; for (const c of boom || []) draw(c, TILE.boom);
    left3(r.m - flags.size); take(at);
  }
  until(total); clock(total);
  const boom = new Set(frames.length ? frames[frames.length - 1][3] || [] : []), mines = new Set(r.mines || []);
  if (r.result === "Won") { for (const c of mines) if (!boom.has(c)) draw(c, TILE.flag); left3(0); }
  else if (r.result === "Lost") { for (const c of mines) if (!boom.has(c) && !flags.has(c)) draw(c, TILE.mine); for (const c of flags) if (!mines.has(c)) draw(c, TILE.wrong); }
  take(total);
  return { cols, rows, out, screen, speed };
}

/* ---- H.264 ---- */
class Bits {
  constructor(size) { this.b = Buffer.alloc(size); this.n = 0; this.cur = 0; this.k = 0; }
  bit(v) { this.cur = (this.cur << 1) | v; if (++this.k === 8) { this.b[this.n++] = this.cur; this.cur = this.k = 0; } }
  u(v, len) { for (let i = len - 1; i >= 0; i--) this.bit((v >>> i) & 1); }
  ue(v) { const len = 32 - Math.clz32(v + 1); this.u(0, len - 1); this.u(v + 1, len); }
  raw(buf) { while (this.k) this.bit(0); buf.copy(this.b, this.n); this.n += buf.length; }
  end() { this.bit(1); while (this.k) this.bit(0); return this.b.subarray(0, this.n); }
}
// 00 00 0x may not appear inside a unit
function nal(type, body) {
  const out = Buffer.alloc(1 + body.length + (body.length >> 1) + 1); let n = 0, zeros = 0; out[n++] = type;
  for (let i = 0; i < body.length; i++) { const v = body[i]; if (zeros === 2 && v <= 3) { out[n++] = 3; zeros = 0; } out[n++] = v; zeros = v ? 0 : zeros + 1; }
  return out.subarray(0, n);
}
function parameterSets(cols, rows) {
  const s = new Bits(64); s.u(66, 8); s.u(0xc0, 8); s.u(40, 8); s.ue(0); s.ue(0); s.ue(2); s.ue(1); s.bit(0); s.ue(cols - 1); s.ue(rows - 1); s.bit(1); s.bit(1); s.bit(0);
  s.bit(1); s.bit(0); s.bit(0); s.bit(1); s.u(5, 3); s.bit(0); s.bit(1); s.u(1, 8); s.u(1, 8); s.u(1, 8); s.bit(0); s.bit(0); s.bit(0); s.bit(0); s.bit(0); s.bit(0); // BT.709 colours
  const p = new Bits(16); p.ue(0); p.ue(0); p.bit(0); p.bit(0); p.ue(0); p.ue(0); p.ue(0); p.bit(0); p.u(0, 2); p.ue(0); p.ue(0); p.ue(0); p.bit(1); p.bit(0); p.bit(0);
  return [nal(0x67, s.end()), nal(0x68, p.end())];
}
function picture(blocks, index, total) {
  const key = !index, b = new Bits(64 + blocks.length * 400);
  b.ue(0); b.ue(key ? 7 : 5); b.ue(0); b.u(index & 15, 4); if (key) b.ue(0);
  if (key) { b.bit(0); b.bit(0); } else { b.bit(0); b.bit(0); b.bit(0); }
  b.ue(0); b.ue(1); // no quality change, no smoothing between blocks
  let next = 0;
  for (const [i, { yuv }] of blocks) { if (!key) b.ue(i - next); b.ue(key ? 25 : 30); b.raw(yuv); next = i + 1; }
  if (!key && next < total) b.ue(total - next);
  return nal(key ? 0x65 : 0x41, b.end());
}

/* ---- MP4 ---- */
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; }, u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
const box = (name, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(name), body]); };
function mp4(r) {
  const { cols, rows, out } = steps(r), W = cols * 16, H = rows * 16, [sps, pps] = parameterSets(cols, rows);
  const samples = out.map((f, i) => { const n = picture(f.blocks, i, cols * rows); return Buffer.concat([u32(n.length), n]); });
  const times = out.map((f, i) => (i + 1 < out.length ? out[i + 1].at - f.at : HOLD)), length = times.reduce((a, b) => a + b, 0), matrix = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000);
  const avcC = box("avcC", Buffer.from([1, 66, 0xc0, 40, 255, 225]), u16(sps.length), sps, Buffer.from([1]), u16(pps.length), pps);
  const avc1 = box("avc1", Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(W, H), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), avcC);
  const moov = (at) => box("moov", box("mvhd", u32(0, 0, 0, 1000, length, 65536), u16(256, 0), u32(0, 0), matrix, Buffer.alloc(24), u32(2)),
    box("trak", box("tkhd", u32(3, 0, 0, 1, 0, length, 0, 0), u16(0, 0, 0, 0), matrix, u32(W * 65536, H * 65536)),
      box("mdia", box("mdhd", u32(0, 0, 0, 1000, length), u16(0x55c4, 0)), box("hdlr", u32(0, 0), Buffer.from("vide"), Buffer.alloc(12), Buffer.from("Replay\0")),
        box("minf", box("vmhd", u32(1, 0, 0)), box("dinf", box("dref", u32(0, 1), box("url ", u32(1)))),
          box("stbl", box("stsd", u32(0, 1), avc1), box("stts", u32(0, times.length), ...times.map((t) => u32(1, t))), box("stss", u32(0, 1, 1)), box("stsc", u32(0, 1, 1, samples.length, 1)), box("stsz", u32(0, 0, samples.length, ...samples.map((s) => s.length))), box("stco", u32(0, 1, at)))))));
  const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2avc1mp41"));
  return Buffer.concat([ftyp, moov(ftyp.length + moov(0).length + 8), box("mdat", ...samples)]);
}

/* ---- PNG of the finished board ---- */
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const chunk = (name, body) => { const d = Buffer.concat([Buffer.from(name), body]); let c = 0xffffffff; for (const v of d) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return Buffer.concat([u32(body.length), d, u32(~c)]); };
function png(r) {
  const { cols, rows, screen } = steps(r), line = cols * 48 + 1, raw = Buffer.alloc(line * rows * 16);
  screen.forEach((b, i) => { const x = i % cols, y = Math.floor(i / cols); for (let k = 0; k < 16; k++) b.rgb.copy(raw, (y * 16 + k) * line + 1 + x * 48, k * 48, k * 48 + 48); });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", Buffer.concat([u32(cols * 16, rows * 16), Buffer.from([8, 2, 0, 0, 0])])), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const size = (r) => { const per = r.w * r.h <= 500 ? 2 : 1; return { width: (Math.max(r.w * per, 8) + 2) * 16, height: (r.h * per + 5) * 16 }; };
module.exports = { mp4, png, size, MAX_SECONDS };
