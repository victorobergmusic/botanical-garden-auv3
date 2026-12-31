/* Botanical Garden – the garden, drawn in characters.
 *
 * The stream is time. At the far left is the sound playing right now, at the far
 * right what was played eight seconds ago. The swell in the water is the actual
 * sound level in the buffer the plants drink from. The leaves drifting by are
 * notes: one leaf, one event.
 */
(function () {
'use strict';
const SECS = 8;
const CHARS = [...new Set(" .,:;'`·-_~=+*#%&@xoO0123456789abcdefghijklmnopqrstuvwxyzåäöABCDEFGHIJKLMNPQRSTUVWXYZ/\\|<>()[]{}?!\"^$♣♠█▓▒░≈│║═╪─┌┐└┘├┤½×←→↑↓•°¤¨")];
const IDX = {}; CHARS.forEach((c, i) => { IDX[c] = i; });
// Inks: water in four strengths, soil, leaves in three, three flower colours
const W0 = 0, W1 = 1, W2 = 2, W3 = 3, SOIL = 4, L1 = 5, L2 = 6, L3 = 7, RED = 8, YEL = 9, VIO = 10, STYLES = 11;

function hash(x, y) { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  const p = hash(i, j), q = hash(i + 1, j), r = hash(i, j + 1), s = hash(i + 1, j + 1);
  return p + (q - p) * u + (r - p) * v + (p - q - r + s) * u * v;
}
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const BLOOM = [RED, L2, YEL, VIO, L3, YEL, VIO];         // vine, bamboo, dandelion, water lily, fern, moss, orchid

// How a leaf from each instrument looks: piano, string, kalimba, flute, yours, sine, analog, analog pad, bowl, claves, tingsha, log drum, rattle
const LEAF = [[' {', '}', RED], [' <', '>', L3], [' (', ')', YEL], [' ~', '~', VIO], [' [', ']', RED], [' ', '', VIO], [' /', '|', YEL], [' /', '\\', YEL], [' ((', '))', VIO], [' |', '|', L3], [' *', '*', RED], [' #', '#', L3], [' :', ':', L3]];

class Garden {
  constructor(canvas) {
    this.c = canvas; this.g = canvas.getContext('2d', { alpha: false });
    this.env = new Float32Array(512); this.bri = new Float32Array(512); this.head = 0; this.headAt = 0; this.colSec = 1024 / 48000;
    this.leaves = []; this.petals = []; this.flash = new Map(); this.flow = 0; this.speed = 0.15; this.t = 0; this.wild = [];
    this.colors = { bg: '#dddddd', ink: '#003333', water: '#114455', leaf: '#336633', soil: '#776644', red: '#cc3311', yel: '#bb8800', vio: '#553399' };
    this.stage = { top: 100, bottom: 100, right: 0 }; this.pos = new Map(); this.last = 0;
  }
  resize() {
    const w = innerWidth, h = innerHeight, s = this.s = 2;
    this.c.width = w * s; this.c.height = h * s; this.w = w; this.h = h;
    this.fs = 22; this.cw = 14; this.ch = 26;
    this.cols = Math.ceil(w * s / this.cw); this.rows = Math.ceil(h * s / this.ch);
    this.ci = new Uint8Array(this.cols * this.rows); this.si = new Uint8Array(this.cols * this.rows);
    this.shape(); this.makeAtlas(); this.paintLand();
  }
  setStage(st) { this.stage = st; if (this.cols) { this.shape(); this.paintLand(); } }
  setColors(c) { this.colors = c; if (this.cols) { this.makeAtlas(); this.paintLand(); } }
  mix(a, b, t) { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)), A = p(a), B = p(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join()})`; }
  makeAtlas() {
    const { bg, water, leaf, soil, red, yel, vio } = this.colors, a = this.atlas = document.createElement('canvas');
    a.width = CHARS.length * this.cw; a.height = STYLES * this.ch;
    const g = a.getContext('2d'); g.font = `${this.fs}px "Departure Mono", monospace`; g.textBaseline = 'alphabetic';
    const fg = [this.mix(bg, water, 0.34), this.mix(bg, water, 0.6), this.mix(bg, water, 0.84), water, this.mix(bg, soil, 0.42), this.mix(bg, leaf, 0.42), this.mix(bg, leaf, 0.72), leaf, red, yel, vio];
    fg.forEach((f, s) => { g.fillStyle = f; CHARS.forEach((c, i) => { g.save(); g.beginPath(); g.rect(i * this.cw, s * this.ch, this.cw, this.ch); g.clip(); g.fillText(c, i * this.cw, s * this.ch + 20); g.restore(); }); });
  }

  /* ----- the ground: course of the stream, beds, paths ----- */
  shape() {
    const R = this.rows, C = this.cols, k = this.s / this.ch, t = this.stage.top * k, b = (this.h - this.stage.bottom) * k, H = this.H = Math.max(12, b - t); this.T = t; this.B = b;
    this.yc = new Float32Array(C); this.hw = new Float32Array(C); this.land = new Uint8Array(C * R); this.landS = new Uint8Array(C * R); this.beds = [];
    for (let i = 0; i < C; i++) { const u = i / C; this.yc[i] = t + H * (0.49 + 0.085 * Math.sin(u * 4.6 + 0.5) + 0.03 * Math.sin(u * 10.3 + 2)); this.hw[i] = H * (0.135 + 0.022 * Math.sin(u * 6.1 + 1.2) + 0.02 * u); }
    const set = (i, j, c, s) => { i |= 0; j |= 0; if (i >= 0 && j >= 0 && i < C && j < R && Math.abs(j - this.yc[i]) > this.hw[i] + 0.6) { this.land[j * C + i] = IDX[c]; this.landS[j * C + i] = s; } };
    for (let i = 0; i < C; i++) for (let j = 0; j < R; j++) {
      const d = Math.abs(j - this.yc[i]) - this.hw[i]; if (d < 0) continue; const h = hash(i, j * 7 + 3), e = noise(i * 0.05 + 9, j * 0.1 + 4);
      if (d < 1.4) { if (h > 0.35) set(i, j, h > 0.8 ? '"' : h > 0.6 ? "'" : ',', L1); }
      else if (d < 2.6) { if (h > 0.8) set(i, j, h > 0.92 ? '"' : ',', L1); }
      else if (e > 0.62) { if (h > 0.9) set(i, j, h > 0.965 ? '"' : "'", L1); }            // grass in tufts
      else if (h > 0.988) set(i, j, '.', SOIL);
    }
    // gravel paths that follow the stream, as in a botanical garden
    for (let i = 0; i < C; i++) for (const sd of [-1, 1]) { const y = this.yc[i] + sd * (this.hw[i] + H * (0.27 + 0.05 * Math.sin(i * 0.05 + sd))); for (let q = 0; q < 2; q++) { const j = Math.round(y) + q; if (j > t && j < b) set(i, j, (i + q) % 3 === 0 ? '·' : hash(i, j) > 0.75 ? '.' : ' ', SOIL); } }
    // beds: small stands of different foliage
    for (let b0 = 0; b0 < C / 9; b0++) {
      const ci = Math.floor(hash(b0, 91) * C), sd = b0 % 2 ? 1 : -1, cj = this.yc[ci] + sd * (this.hw[ci] + 2.5 + hash(b0, 17) * H * 0.24), kind = Math.floor(hash(b0, 23) * 5), n = 8 + hash(b0, 31) * 16;
      for (let q = 0; q < n; q++) { const i = ci + Math.round((hash(b0, q) + hash(q, b0) - 1) * 9), j = cj + (hash(b0 + 7, q) - 0.5) * 3.4, s = hash(q, b0 + 3) > 0.45 ? L2 : L1; if (j < t + 1 || j > b - 2) continue;
        if (kind === 0) { set(i, j, '"', s); set(i + 1, j, "'", L1); } else if (kind === 1) { set(i, j, '(', s); set(i + 1, j, ')', s); } else if (kind === 2) { set(i, j, '|', s); set(i, j - 1, '^', s); } else if (kind === 3) { set(i - 1, j, '\\', s); set(i, j, '|', s); set(i + 1, j, '/', s); } else set(i, j, '♣', s); }
    }
    // shrubs and trees along the outer edge
    for (let i = 1; i < C - 3; i += 2) for (const [y0, dir] of [[t + 1, 1], [b - 2, -1]]) {
      if (noise(i * 0.09 + (dir > 0 ? 0 : 50), 2) < 0.5) continue; const n = 1 + Math.floor(hash(i, dir + 5) * 4);
      for (let q = 0; q < n; q++) set(i + (q % 2), y0 + dir * q, hash(i, q) > 0.45 ? '♣' : hash(i, q + 9) > 0.5 ? '♠' : '&', hash(i, q + 4) > 0.6 ? L2 : L1);
    }
  }
  paintLand() {
    const l = this.layer || (this.layer = document.createElement('canvas')); l.width = this.c.width; l.height = this.c.height; const g = l.getContext('2d');
    g.fillStyle = this.colors.bg; g.fillRect(0, 0, l.width, l.height);
    for (let j = 0, k = 0; j < this.rows; j++) for (let i = 0; i < this.cols; i++, k++) if (this.land[k]) g.drawImage(this.atlas, this.land[k] * 14, this.landS[k] * 26, 14, 26, i * 14, j * 26, 14, 26);
  }

  /* ----- for the transparent video: only the characters ----- */
  glyphs() {                                      // how much each character covers of its cell
    const c = document.createElement('canvas'), n = CHARS.length, out = new Uint8Array(n * 364); c.width = n * 14; c.height = 26; const g = c.getContext('2d', { willReadFrequently: true }); g.font = `${this.fs}px "Departure Mono", monospace`; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
    CHARS.forEach((q, i) => { g.save(); g.beginPath(); g.rect(i * 14, 0, 14, 26); g.clip(); g.fillText(q, i * 14, 20); g.restore(); });
    const d = g.getImageData(0, 0, n * 14, 26).data; for (let i = 0; i < n; i++) for (let y = 0; y < 26; y++) for (let x = 0; x < 14; x++) out[i * 364 + y * 14 + x] = d[(y * n * 14 + i * 14 + x) * 4 + 3];
    return out;
  }
  inks() { const { water, leaf, soil, red, yel, vio } = this.colors; return [[water, 0.34], [water, 0.6], [water, 0.84], [water, 1], [soil, 0.42], [leaf, 0.42], [leaf, 0.72], [leaf, 1], [red, 1], [yel, 1], [vio, 1]].map(([c, a]) => [...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255), a]); }
  cells(r0, rows) { const o = new Uint16Array(rows * this.cols); for (let k = 0, q = r0 * this.cols; k < o.length; k++, q++) o[k] = this.ci[q] ? this.si[q] << 8 | this.ci[q] : this.land[q] ? this.landS[q] << 8 | this.land[q] : 0; return o; }

  /* ----- in ----- */
  push(env) { for (let i = 0; i < env.length; i += 2) { this.head++; const k = this.head % 512; this.env[k] = Math.min(1, Math.pow(env[i] * 1.5, 0.55)); this.bri[k] = env[i + 1]; } if (env.length) this.headAt = performance.now(); }
  note(name, kind, midi) {                        // a note becomes a leaf in the stream, and sometimes a wildflower on land
    const v = clamp((78 - midi) / 30, -0.8, 0.8); this.leaves.push({ text: name, k: kind, t: this.flow, v: v * 0.8 + (hash(this.head, 5) - 0.5) * 0.2 }); if (this.leaves.length > 40) this.leaves.shift();
    if (Math.random() < 0.34 && this.wild.length < 90) for (let q = 0; q < 12; q++) {
      const i = Math.floor(Math.random() * this.cols), sd = Math.random() < 0.5 ? -1 : 1, j = Math.round(this.yc[i] + sd * (this.hw[i] + 2 + Math.random() * this.H * 0.3));
      if (j > this.T + 1 && j < this.B - 1 && !this.wild.some(w => Math.abs(w.i - i) < 3 && Math.abs(w.j - j) < 2)) { this.wild.push({ i, j, t: this.t, c: kind === 4 ? YEL : LEAF[kind][2], k: Math.floor(Math.random() * 4) }); break; }
    }
  }
  hit(id, w) { this.flash.set(id, Math.min(1.4, (this.flash.get(id) || 0) * 0.5 + 0.5 + w)); }
  clear() { this.wild = []; this.leaves = []; this.petals = []; }

  /* ----- coordinates ----- */
  // v is height as nine equal steps of pitch: 0 to 4/9 is the land above, the middle ninth the stream, 5/9 to 1 the land below. w is the place across the stream.
  toStream(x, y) {
    const i = clamp(Math.floor(x * 2 / 14), 0, this.cols - 1), j = y * 2 / 26, d = (j - this.yc[i]) / this.hw[i], top = this.yc[i] - this.hw[i], bot = this.yc[i] + this.hw[i], Z = 4 / 9;
    const v = d < -1 ? Z * (j - this.T) / (top - this.T) : d > 1 ? 1 - Z * (this.B - j) / (this.B - bot) : 0.5 + d / 18;
    return { u: clamp(i / this.cols, 0.01, 0.99), v: clamp(v, 0, 0.999), w: clamp((clamp(d, -0.92, 0.92) + 1) / 2, 0, 0.999), inside: Math.abs(d) < 1 };
  }
  // The root is always in the water, near the bank the plant stands on. s: how far out on land, -1 (top) to 1 (bottom).
  anchor(u, v) { const i = clamp(Math.round(u * this.cols), 0, this.cols - 1), k = (v - 0.5) * 18, s = Math.abs(k) <= 1 ? 0 : (k - Math.sign(k)) / 8; return { i, j: this.yc[i] + (s ? Math.sign(s) * (0.55 + 0.3 * Math.abs(s)) : clamp(k, -0.92, 0.92)) * this.hw[i], s }; }
  near(x, y, plants) {
    let best = null, bd = 40;
    for (const e of plants) { const p = this.pos.get(e.id); if (!p || p.ax == null) continue;
      for (const [i, j] of [[p.ax, p.ay], [p.bx, p.by], [p.bx, p.by - 4], [p.bx, p.by - p.h * 0.8], p.lab || [p.bx, p.by]]) { const d = Math.hypot(i * 7 - x, j * 13 - y); if (d < bd) { bd = d; best = e; } } }
    return best;
  }
  put(i, j, c, s) { i = Math.round(i); j = Math.round(j); if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return; const q = IDX[c]; if (q == null) return; const k = j * this.cols + i; this.ci[k] = q; this.si[k] = s; }
  text(i, j, t, s) { let n = 0; for (const c of t) { if (c !== ' ') this.put(i + n, j, c, s); n++; } }

  /* ----- the plants ----- */
  plant(e, x, y, h, g, fl, sw) {                  // (x, y) is the foot, h full height in rows, g growth 0 to 1
    const T = this.t, bl = BLOOM[e.type], S = e.mute ? L1 : fl > 0.5 ? L3 : L2, D = e.mute ? L1 : L3, F = e.mute ? L1 : bl, top = Math.max(1, h * (0.25 + 0.75 * g));
    const bend = r => sw * (r / h) * (r / h) * 3.2, open = g > 0.55, r1 = k => hash(e.id * 13 + k, 7);
    const P = (dx, dy, c, s) => this.put(x + dx + bend(dy), y - dy, c, s);
    if (e.type !== 3 && e.type !== 5) { P(-1, 0, '\\', S); P(1, 0, '/', S); P(0, 0, '|', D); }
    switch (e.type) {
      case 0:                                     // vine: winds around its own loop
        for (let r = 0; r <= top; r += 0.5) { const a = r * 1.05 + e.id, dx = Math.sin(a) * (1.3 + r * 0.12), c = Math.cos(a); P(dx, r, c > 0.45 ? '/' : c < -0.45 ? '\\' : dx > 0 ? ')' : '(', D);
          if (r % 1 === 0 && r > 0.4) { const sd = dx > 0 ? 1 : -1; P(dx + sd * 1.6, r, '&', D); P(dx + sd * 2.6, r, '%', S); if (r1(r * 2) > 0.35) P(dx + sd * 3.6, r, sd > 0 ? '>' : '<', S); }
          if (r % 2 === 0 && r > 1) { const sd = dx > 0 ? -1 : 1; P(dx + sd * 1.8, r + 0.4, sd > 0 ? '}' : '{', S); }
          if (open && r > 2 && r % 2.5 === 0) P(dx - (dx > 0 ? 2 : -2), r, fl > 0.4 ? '@' : '*', F); }
        break;
      case 1:                                     // bamboo: one joint per repeat
        [[-6, 0.55], [-3, 0.82], [0, 1], [3, 0.9], [6, 0.68]].forEach(([dx, m], q) => { const H = top * m; for (let r = 0; r <= H; r++) P(dx, r, (r + q) % 3 === 2 ? '╪' in IDX ? '╪' : '=' : '║', fl > 0.3 && Math.floor(T * 22) % 5 === (r % 5) ? RED : (r + q) % 3 === 2 ? D : S);
          const up = Math.floor(H); P(dx, up + 1, '|', D); P(dx - 1, up + 1, '\\', D); P(dx + 1, up + 1, '/', D); P(dx + 2, up + 2, '/', S); P(dx - 2, up + 2, '\\', S); for (let n = 1; n < up; n += 2) { const a = (n + q) % 4 < 2 ? 1 : -1; P(dx + a, n + 0.4, a > 0 ? '/' : '\\', S); P(dx + a * 2, n + 1, a > 0 ? '~' : '~', S); } });
        break;
      case 2: {                                   // dandelion: the seed head lets go when it plays
        for (let r = 0; r < top; r++) P(0, r, '│', D);
        P(-2, 0, '<', S); P(2, 0, '>', S); P(-3, 0, '-', S); P(3, 0, '-', S); P(-2, 1, '\\', S); P(2, 1, '/', S); P(-4, 0.5, '<', S); P(4, 0.5, '>', S); P(-3, 1, '\\', D); P(3, 1, '/', D); if (g > 0.5) { P(5, 0, '|', S); P(5, 1, '|', S); P(5, 2, '|', S); P(5, 3, 'o', F); P(-5, 0, '|', S); P(-5, 1, '|', S); P(-5, 2, '@', F); }
        const R = g < 0.35 ? 0.6 : 1.4 + 1.9 * g + fl * 0.35; for (let q = 0; q < 44; q++) { const a = q / 44 * 6.283, rr = R * [1, 0.45, 0.8][q % 3]; if (fl > 0.5 && r1(q + Math.floor(T * 3)) < 0.45) continue; P(Math.cos(a) * rr * 1.85, top + 0.6 + Math.sin(a) * rr, '*·+'[q % 3], [F, S, F][q % 3]); } P(0, top + 0.6, 'o', D);
        break; }
      case 3: {                                   // water lily: lies on the water and holds the note
        const w = 3 + g * 4.5; for (let dx = -w; dx <= w; dx++) { const q = Math.sqrt(1 - (dx / (w + 0.4)) ** 2); if (dx > w * 0.45 && dx < w * 0.45 + 1.2) continue; this.put(x + dx, y, q < 0.5 ? (dx < 0 ? '(' : ')') : '=', D); if (q > 0.55) { this.put(x + dx, y + 1, '-', S); } }
        if (g > 0.3) { const b = Math.round(1 + g * 1.4 + fl * 0.8); for (let q = -b; q <= b; q++) this.put(x + q, y - 1 - (Math.abs(q) < b ? 1 : 0), q < 0 ? '\\' : q > 0 ? '/' : '|', F); for (let q = -b + 1; q < b; q++) this.put(x + q, y - 1, q === 0 ? '@' : q < 0 ? '(' : ')', q === 0 ? YEL : F); if (g > 0.8) this.put(x, y - 3, 'v' in IDX ? 'v' : '|', F); }
        break; }
      case 4:                                     // fern: unrolls, backwards
        for (const [dir, m] of [[-1.15, 0.62], [1.15, 0.7], [-0.75, 0.95], [0.75, 1.05], [-0.25, 1.2]]) for (let q = 0; q <= 1; q += 0.045) { if (q > 0.2 + g * 0.8) { if (q < 0.28 + g * 0.8) P(dir * q * h * 1.15, top * m * Math.sin(q * 1.9), '@', D); break; }
          const dx = dir * q * h * 1.15, dy = top * m * Math.sin(q * 1.9); P(dx, dy, Math.abs(dir) < 0.5 ? '|' : dir * Math.cos(q * 1.9) > 0 ? '/' : '\\', D); if (q > 0.1) { P(dx, dy + 1, fl > 0.4 ? '"' : "'", D); P(dx - 1, dy + 0.6, '`', S); P(dx + 1, dy - 0.7, fl > 0.4 ? '*' : ',', S); } }
        break;
      case 5: {                                   // moss: a cushion that crackles
        const w = 3 + g * 6; for (let dx = -w; dx <= w; dx++) { const H = (1 - (dx / w) ** 2) * (1 + g * 2.2); for (let r = 0; r < H; r++) { const k = hash(dx + 40 + e.id, r); this.put(x + dx, y - r, fl > 0.35 && k > 0.6 ? '*' : k > 0.66 ? '&' : k > 0.33 ? '%' : ':', fl > 0.35 && k > 0.6 ? F : k > 0.5 ? D : S); } if (g > 0.5 && hash(dx, e.id) > 0.72) { this.put(x + dx, y - H - 0.6, '|', S); this.put(x + dx, y - H - 1.5, '°', F); } }
        break; }
      default: {                                  // orchid: one flower per partial
        const N = Math.max(2, Math.min(4, Math.round((e.parts || 5) * 0.45))), dir = e.id % 2 ? 1 : -1; let k = 0;
        for (const s of [-1, 1]) for (const [m, L] of [[0.55, 7], [1.1, 4]]) for (let q = 1; q < L; q++) { P(s * q, m * q * (1.25 - q / L * 0.7), s > 0 ? '/' : '\\', D); P(s * q, m * q * (1.25 - q / L * 0.7) - 0.9, s > 0 ? '/' : '\\', S); }
        for (let r = 0; r <= top; r += 0.5) { const f = r / h, dx = dir * f * f * 5; P(dx, r, f < 0.45 ? '|' : dir > 0 ? '/' : '\\', D);
          const at = (k + 1.6) / (N + 1.2) * h; if (r >= at && k < N && r > 1.5) { const lit = fl > 0.12 && Math.floor((1.4 - fl) * 8) === k, sd = k % 2 ? 1 : -1; P(dx + sd * 2 - 1, r, '(', F); P(dx + sd * 2, r, lit ? 'O' : '%', lit ? RED : F); P(dx + sd * 2 + 1, r, ')', F); P(dx + sd, r, '-', D); if (open) { P(dx + sd * 2 - 1, r + 1, '\\', F); P(dx + sd * 2 + 1, r + 1, '/', F); P(dx + sd * 2, r + 1, '|', F); P(dx + sd * 2, r - 1, 'v', F); } k++; } }
      }
    }
  }

  draw(now, st) {
    const C = this.cols, R = this.rows, ci = this.ci, si = this.si, dt = Math.min(0.1, (now - this.last) / 1000 || 0.03); this.last = now; this.t += dt;
    this.speed += ((st.playing ? 1 : 0.16) - this.speed) * 0.06; this.flow += dt * this.speed;
    const cps = C / SECS, shift = this.flow * cps, lead = Math.min(3, (now - this.headAt) / 1000 / this.colSec), q = 1 + Math.round((1 - st.clk) * 3.4);
    ci.fill(0);

    // the water: the sound itself
    for (let i0 = 0; i0 < C; i0++) {
      const i = i0 - (i0 % q), u = i / C, off = Math.sin(this.flow * 2.1 + i * 0.06) * st.sway * st.sway * 1.8, hw = this.hw[i0], yc = this.yc[i0] + off;
      const fh = this.head + lead - 1 - u * SECS / this.colSec, k0 = Math.floor(fh), A = this.env[((k0 % 512) + 512) % 512], B = this.env[(((k0 + 1) % 512) + 512) % 512], a = k0 < 1 ? 0 : A + (B - A) * (fh - k0), br = this.bri[((k0 % 512) + 512) % 512] > 0.3;
      const j0 = Math.ceil(yc - hw), j1 = Math.floor(yc + hw);
      for (let jj = j0; jj <= j1; jj++) {
        if (jj < 0 || jj >= R) continue; const j = jj - (jj % q), v = (j - yc) / hw, av = Math.abs(v), k = jj * C + i0;
        if (jj === j0 || jj === j1) { ci[k] = IDX[hash(i0, jj) > 0.4 ? '-' : '~']; si[k] = W2; continue; }
        const x = i - shift * (st.cycle > 0.02 && hash(j, 77) < st.cycle * 0.45 ? -0.5 : 1) * (1 - 0.3 * v * v), w = a * 0.9 * (0.82 + 0.36 * noise(x * 0.2, j * 0.5));
        let c = 0, s = 0;
        if (av < w) {
          const d = (1 - av / w) * (0.45 + a * 0.75) + (noise(x * 0.7, j * 1.3) - 0.5) * 0.4;
          if (d > 0.72) { c = br ? '%' : '#'; s = W3; } else if (d > 0.5) { c = br ? '*' : '+'; s = W3; } else if (d > 0.3) { c = br ? 'x' : '='; s = W2; } else if (d > 0.12) { c = '≈'; s = W2; } else { c = '~'; s = W1; }
        } else { const n = noise(x * 0.09, j * 0.55 + 20) * 0.65 + noise(x * 0.24 + 7, j * 1.1) * 0.35; if (n > 0.62) { c = '~'; s = W1; } else if (n > 0.53) { c = '-'; s = W0; } else if (n > 0.46) { c = '·'; s = W0; } }
        if (c) { ci[k] = IDX[c]; si[k] = s; }
      }
    }

    // wildflowers: the memory of what has been played
    for (const w of this.wild) { const g = this.t - w.t, s = [L2, L3, w.c][0]; this.put(w.i, w.j, g < 0.5 ? '.' : '|', s); if (g > 0.5) this.put(w.i, w.j - 1, g < 1.1 ? '.' : '*o@%'[w.k], w.c); if (g > 1.6 && w.k > 1) { this.put(w.i - 1, w.j - 1, '(', w.c); this.put(w.i + 1, w.j - 1, ')', w.c); } else if (g > 1.6) this.put(w.i + (w.i % 2 ? 1 : -1), w.j, ',', L2); }

    // leaves with note names, on their way downstream
    for (const l of this.leaves) { const x = Math.floor((this.flow - l.t) * cps) - 3; if (x > C) continue; const m = clamp(x + 2, 0, C - 1), y = this.yc[m] + l.v * this.hw[m] + Math.sin(this.flow * 1.7 + l.t) * 0.35, t = LEAF[l.k][0] + l.text + LEAF[l.k][1] + ' '; for (let n = 0; n < t.length; n++) this.put(x + n, y, t[n], LEAF[l.k][2]); }
    this.leaves = this.leaves.filter(l => this.flow - l.t < SECS + 1);

    // plants: root in the water, stem on the bank
    const labels = [];
    for (const e of st.plants) {
      let p = this.pos.get(e.id); if (!p) this.pos.set(e.id, p = { u: e.u, v: e.v, g: 0 }); p.u += (e.u - p.u) * 0.3; p.v += (e.v - p.v) * 0.3; p.g += (Math.max(0.12, e.grow) - p.g) * 0.05;
      const fl = this.flash.get(e.id) || 0; this.flash.set(e.id, fl * 0.86);
      const { i: ax, j: ay, s: out } = this.anchor(p.u, p.v), up = p.v < 0.5, sel = e.id === st.sel, lily = e.type === 3;
      const bx = lily ? ax : clamp(ax + (up ? 1 : 4), 6, C - 8), bank = this.yc[clamp(bx, 0, C - 1)] + (up ? -1 : 1) * this.hw[clamp(bx, 0, C - 1)];
      // on land it stands where it was put, always tall enough to reach the spot that was tapped
      const by = lily ? ay : out < 0 ? bank - 1 + out * Math.max(0, bank - 1 - this.T - 9) : out > 0 ? Math.min(bank + Math.max(2, out * (this.B - bank)), this.B - 2) : up ? bank - 1 : Math.min(bank + 4, this.B - 3), h = up ? clamp(by - this.T - 2, 5, 13) : clamp(by - this.T - 6, 6, 11);
      Object.assign(p, { ax, ay, bx, by, h: lily ? 2 : h });
      const sw = Math.sin(this.t * (0.5 + st.wind) + e.id * 1.7 + ax * 0.03) * (0.25 + st.wind * 1.1) + (st.sway * 0.4) * Math.sin(this.t * 2.3 + e.id);
      // rings where the root drinks
      const rr = 1.3 + fl * 1.8 + (e.wait ? (this.t * 2) % 2 : 0); for (let a = 0; a < 12; a++) { const th = a / 12 * 6.283; this.put(ax + Math.cos(th) * rr * 1.9, ay + Math.sin(th) * rr, e.wait ? '.' : Math.abs(Math.cos(th)) > 0.6 ? (Math.cos(th) < 0 ? '(' : ')') : '-', sel ? RED : W3); }
      if (!lily) { const n = Math.max(1, Math.round(Math.abs(by - ay))); for (let s = 1; s <= n; s++) { const f = s / n; this.put(ax + (bx - ax) * f * f + Math.sin(s * 1.3 + e.id) * 0.6, ay + (by - ay) * f, hash(s, e.id) > 0.5 ? ':' : '|', sel ? RED : SOIL === 4 ? L2 : L2); } }
      this.put(ax, ay, e.wait ? '?' : 'o', sel ? RED : W3);
      this.plant(e, bx, by, h, p.g, fl, sw);
      labels.push({ e, p, up, sel, lily });
      if (fl > 0.8 && this.petals.length < 90) for (let n = 0; n < 2; n++) this.petals.push({ i: ax, j: ay, v: (Math.random() - 0.5) * this.hw[ax] * 0.9, t: this.flow, c: '•*·o\':"'[e.type], s: BLOOM[e.type] });
      if (fl > 0.8 && e.type === 2 && this.petals.length < 90) this.petals.push({ i: bx, j: by - h * p.g, air: 1, v: Math.random() * 4 - 3, t: this.flow, c: '*', s: YEL });
    }
    for (const id of this.pos.keys()) if (!st.plants.some(e => e.id === id)) { this.pos.delete(id); this.flash.delete(id); }

    // petals: the plants' own sounds drift on
    this.petals = this.petals.filter(s => this.flow - s.t < (s.air ? 3.4 : 2.6));
    for (const s of this.petals) { const a = this.flow - s.t, x = Math.round(s.i + a * cps * (s.air ? 0.45 : 1)); if (x < C && x >= 0) this.put(x, s.air ? s.j + s.v * a * 0.6 + Math.sin(a * 4 + s.v) : s.j - this.yc[clamp(s.i, 0, C - 1)] + this.yc[x] + s.v * Math.min(1, a), s.c, s.s); }
    for (const t of st.touches) { const ti = clamp(Math.round(t.u * C), 0, C - 1), p = { i: ti, j: this.yc[ti] + (t.w * 2 - 1) * this.hw[ti] }; for (let a = 0; a < 20; a++) this.put(p.i + Math.cos(a / 20 * 6.283) * 6.5, p.j + Math.sin(a / 20 * 6.283) * 3.5, '•', RED); this.put(p.i, p.j, '×', RED); }

    // onto the canvas
    const g = this.g, at = this.atlas, N = C * R; g.drawImage(this.layer, 0, 0);
    // clear the ground behind plants so characters never overlap
    g.fillStyle = this.colors.bg; for (let k = 0; k < N; k++) if (ci[k] && this.land[k]) g.fillRect((k % C) * 14, Math.floor(k / C) * 26, 14, 26);
    for (let j = 0, k = 0; j < R; j++) for (let i = 0; i < C; i++, k++) if (ci[k]) g.drawImage(at, ci[k] * 14, si[k] * 26, 14, 26, i * 14, j * 26, 14, 26);
    if (st.labels) this.signs(labels, st);
  }

  // signs, as in a botanical garden, and time along the stream
  signs(labels, st) {
    const g = this.g, C = this.colors, rightEdge = this.c.width - this.stage.right * 2 - 12, used = []; g.textBaseline = 'middle';
    g.font = '27px "Spline Mono", monospace'; g.fillStyle = C.water;
    for (let s = 0; s < SECS; s += 2) { const i = clamp(Math.round(s / SECS * this.cols) + 1, 0, this.cols - 1), y = (this.yc[i] + this.hw[i] + 1.7) * 26, t = s ? `${s} s ago` : 'now', w = g.measureText(t).width; if (i * 14 + w + 20 > rightEdge) continue; g.fillStyle = C.bg; g.fillRect(i * 14 - 4, y - 16, w + 26, 32); g.fillStyle = C.water; g.fillRect(i * 14, y - 24, 3, 38); g.fillText(t, i * 14 + 12, y); used.push([i * 14 - 4, y - 18, w + 26, 36]); }
    for (const { e, p, up, sel, lily } of labels.sort((a, b) => b.sel - a.sel)) {
      const n = String(st.plants.indexOf(e) + 1), name = st.names[e.type], sub = e.wait ? 'waiting for sound' : e.mute ? 'muted' : `${e.semi > 0 ? '+' : ''}${e.semi} semitones`;
      g.font = '33px "Departure Mono", monospace'; const w1 = g.measureText(name).width, wn = 40; g.font = '27px "Spline Mono", monospace'; const w = Math.max(w1 + wn + 14, g.measureText(sub).width + 12) + 8, h = 74;
      const X = p.bx * 14 + 14, Y = p.by * 26; let best = null;
      for (const [dx, dy] of [[70, up ? -70 : -20], [-70 - w, up ? -70 : -20], [80, -150], [-80 - w, -150], [70, 30], [-60 - w, 30], [80, -230], [-80 - w, -230], [60, 100], [-60 - w, 100]]) {
        const x = clamp(X + dx, 14, rightEdge - w), y = clamp(Y + dy, this.T * 26 + 6, this.B * 26 - h - 4), hit = used.reduce((s, r) => s + Math.max(0, Math.min(x + w, r[0] + r[2]) - Math.max(x, r[0])) * Math.max(0, Math.min(y + h, r[1] + r[3]) - Math.max(y, r[1])), 0) + Math.abs(x - X - dx) * 20;
        if (!best || hit < best.hit) best = { x, y, hit }; if (hit === 0) break;
      }
      const { x, y } = best, ink = sel ? C.red : C.ink; used.push([x, y, w, h]); p.lab = [(x + w / 2) / 14, (y + h / 2) / 26];
      g.fillStyle = C.bg; g.fillRect(x, y, w, h); g.fillStyle = ink; g.fillRect(x, y, wn, 38); g.font = '33px "Departure Mono", monospace'; g.fillText(name, x + wn + 12, y + 20); g.fillStyle = C.bg; g.fillText(n, x + 11, y + 20);
      g.font = '27px "Spline Mono", monospace'; g.fillStyle = ink; g.fillText(sub, x + 2, y + 57);
    }
  }
}
window.Garden = Garden;
})();
