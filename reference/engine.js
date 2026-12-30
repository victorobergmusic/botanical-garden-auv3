/* Botanical Garden – the sound engine.
 *
 * All DSP lives in a plain class with no dependencies. The same file runs in three modes:
 *   1. AudioWorklet (normally)
 *   2. ScriptProcessor on the main thread (fallback when worklets are blocked)
 *   3. Node, for test renders (see tools/render.js)
 *
 * Signal path:
 *   source (acoustic models + synthetic nature, your own sound, or a file) ──> THE STREAM (ring buffer, eight visible seconds)
 *                              │
 *        plants drink short cuttings from the stream and play them: grains, micro-loops, partials
 *                              │
 *        stream speed ─> echo ─> mist ─> sway ─> autumn ─> out
 *                              │
 *        (mist can also be moved to the end, after autumn)
 *                              │
 *        cycle: the output flows back up into the stream
 */
(function (root) {
'use strict';

const TAU = Math.PI * 2;
const RIVER_SECONDS = 8;
const SNIP_SECONDS = 1.4;
const MAX_PLANTS = 8;
const SCALES = [
  [0, 3, 5, 7, 10],          // minor pentatonic
  [0, 2, 4, 7, 9],           // major pentatonic
  [0, 2, 3, 5, 7, 9, 10],    // dorian
  [0, 2, 4, 6, 7, 9, 11],    // lydian
  [0, 2, 5, 7, 9],           // open
];
// Moves between chords, as scale degrees.
const PROGRESSIONS = [[0, 3, 1, 4], [0, 2, 4, 3], [0, 4, 0, 2], [0, 1, 3, 1], [0, 3, 0, 4]];
// Height of the root in the stream -> transposition. Only intervals that blend with the source.
const PITCHES = [24, 19, 12, 7, 0, -5, -12, -17, -24];   // a plant's pitch by height: four zones above the stream, the stream itself, four below
const HAND = [24, 19, 12, 7, 0, -5, -12, -24];           // a finger in the water: across the stream
// Stream speeds. Pitch follows, so the steps are pure intervals.
const CLOCKS = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 2 / 3, 3 / 4, 1];
const TYPES = ['vine', 'bamboo', 'dandelion', 'water lily', 'fern', 'moss', 'orchid'];

const DEFAULTS = {
  tempo: 76, root: 2, scale: 0, voice: 4,
  rain: 0.5, register: 0.45, light: 0.45, nature: 0.35, wander: 0.4, direct: 0.32,
  cutting: 0.4, growth: 0.4, wind: 0.4, stream: 1, cycle: 0.15, sway: 0.25, mist: 0.4,
  echo: 0.3, autumn: 0.12, volume: 0.8, swing: 0.2, mix: 0.5, mistLast: 0,
};

function rngFrom(seed) {
  let s = (seed * 2654435761 + 1013904223) >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A seed: the same number always gives the same key, tempo, instrument and climate.
function seedling(seed) {
  const r = rngFrom(seed ^ 0x5bd1e995), x = (a, b) => Math.round((a + (b - a) * r()) * 100) / 100;
  return {
    tempo: Math.round(x(56, 92)), root: Math.floor(r() * 12), scale: Math.floor(r() * SCALES.length), voice: [0, 1, 2, 3, 4, 4, 4][Math.floor(r() * 7)],
    rain: x(0.35, 0.65), register: [0, 0.5, 0.5, 0.5, 1][Math.floor(r() * 5)], light: x(0.25, 0.75), nature: x(0.2, 0.6), wander: x(0.15, 0.7), direct: x(0.2, 0.42),
    cutting: x(0.25, 0.62), growth: x(0.25, 0.65), wind: x(0.25, 0.7), stream: [1, 1, 1, 0.875, 0.75, 0.625][Math.floor(r() * 6)], cycle: x(0.05, 0.4), sway: x(0.12, 0.45), mist: x(0.3, 0.65),
    echo: x(0.15, 0.5), autumn: x(0.03, 0.26), swing: x(0.05, 0.5),
  };
}
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/* ---------- Voices of the source ---------- */

class Voice {
  constructor(sr) {
    this.sr = sr;
    this.on = false;
    this.ks = new Float32Array(Math.ceil(sr / 30) + 4);
    this.re = new Float64Array(7); this.im = new Float64Array(7);
    this.cr = new Float64Array(7); this.ci = new Float64Array(7);
    this.amp = new Float64Array(7);
  }
  start(kind, freq, vel, tone, rnd) {
    const sr = this.sr;
    this.on = true; this.kind = kind; this.t = 0; this.vel = vel; this.f = freq;
    this.pan = 0.5 + (rnd() - 0.5) * 0.5;
    this.lp = 0; this.lp2 = 0; this.nz = 1;
    this.life = 6 * sr;
    if (kind === 0) {                       // felt: muted piano
      const B = 0.0004;
      const base = 1.5 * Math.pow(220 / freq, 0.45);
      this.n = 6;
      for (let k = 0; k < 6; k++) {
        const n = k + 1;
        const f = freq * n * Math.sqrt(1 + B * n * n) * (k === 5 ? 1 : 1 + (rnd() - 0.5) * 0.0008);
        const w = TAU * f / sr;
        const tau = base / Math.pow(n, 0.75) * (0.8 + tone * 0.5);
        const r = f < sr * 0.45 ? Math.exp(-1 / (tau * sr)) : 0;
        this.cr[k] = Math.cos(w) * r; this.ci[k] = Math.sin(w) * r;
        this.re[k] = 0; this.im[k] = 1;
        this.amp[k] = Math.pow(0.24 + tone * 0.4, k) / (1 + k * 0.25);
      }
      this.nz = 1; this.life = base * 5 * sr;
    } else if (kind === 1) {                // plucked string
      const len = Math.min(sr / freq - 0.5, this.ks.length - 3);   // never below the lowest note the buffer can hold
      this.kl = Math.floor(len); this.kf = len - this.kl; this.kp = 0;
      const c = 0.15 + tone * 0.6; let z = 0;
      const pick = Math.max(2, Math.floor(this.kl * 0.17));
      for (let i = 0; i <= this.kl; i++) { z += c * ((rnd() * 2 - 1) - z); this.ks[i] = z; }
      for (let i = this.kl; i >= pick; i--) this.ks[i] -= this.ks[i - pick] * 0.7;
      this.kd = Math.pow(0.001, 1 / (freq * (2.2 + tone * 2)));
      this.ka = 0; this.life = 4.5 * sr;
    } else if (kind === 2) {                // kalimba: tone, tine and a little wood
      this.p1 = 0; this.p2 = 0; this.p3 = 0;
      this.w1 = TAU * freq / sr; this.w2 = TAU * freq * 5.43 / sr; this.w3 = TAU * freq * 2.004 / sr;
      this.e1 = 1; this.e2 = 1;
      this.d1 = Math.exp(-1 / (0.75 * Math.pow(330 / freq, 0.4) * sr)); this.d2 = Math.exp(-1 / (0.055 * sr));
      this.ix = 0.35 + tone * 1.5; this.nz = 1; this.life = 6 * sr;
    } else {                                // flute: breath
      this.p1 = rnd() * TAU; this.p2 = rnd() * TAU;
      this.w1 = TAU * freq / sr; this.w2 = TAU * freq * 1.003 / sr;
      this.dur = (0.7 + rnd() * 1.1) * sr; this.env = 0; this.tone = tone; this.life = this.dur + 1.6 * sr;
    }
  }
  render(out, dl, dr, n, rnd) {
    const sr = this.sr, g = this.vel, pl = Math.cos(this.pan * 1.5708), pr = Math.sin(this.pan * 1.5708);
    for (let i = 0; i < n; i++) {
      let s = 0; const t = this.t++;
      if (this.kind === 0) {
        for (let k = 0; k < this.n; k++) {
          const a = this.re[k], b = this.im[k];
          this.re[k] = a * this.cr[k] - b * this.ci[k];
          this.im[k] = a * this.ci[k] + b * this.cr[k];
          s += this.re[k] * this.amp[k];
        }
        const att = t < 0.006 * sr ? t / (0.006 * sr) : 1;
        this.nz *= 0.9986;                  // the felt hammer
        this.lp += 0.06 * ((rnd() * 2 - 1) * this.nz - this.lp);
        s = s * 0.42 * att + this.lp * 0.35;
      } else if (this.kind === 1) {
        const a = this.ks[this.kp], b = this.ks[(this.kp + 1) % (this.kl + 1)];
        const y = (a * (1 - this.kf * 0.5 - 0.25) + b * (this.kf * 0.5 + 0.25)) * this.kd;
        this.ks[this.kp] = y; this.kp = (this.kp + 1) % (this.kl + 1);
        s = a * 1.5;
      } else if (this.kind === 2) {
        this.p1 += this.w1; this.p2 += this.w2; this.p3 += this.w3;
        this.e1 *= this.d1; this.e2 *= this.d2;
        const att = t < 40 ? t / 40 : 1;
        this.nz *= 0.996; this.lp += 0.12 * ((rnd() * 2 - 1) * this.nz - this.lp);
        s = this.lp * 0.3 + (Math.sin(this.p1 + Math.sin(this.p2) * this.ix * this.e2) * this.e1
           + Math.sin(this.p3) * 0.22 * this.e1 * this.e1) * 0.42 * att;
      } else {
        const tgt = t < this.dur ? 1 : 0;
        this.env += (tgt - this.env) * (tgt ? 1 / (0.13 * sr) : 1 / (0.35 * sr));
        this.p1 += this.w1; this.p2 += this.w2;
        let x = 0;
        x = Math.sin(this.p1) + 0.33 * Math.sin(this.p1 * 3) * this.tone + 0.5 * Math.sin(this.p2 * 2) * this.tone
          + 0.7 * Math.sin(this.p2);
        const breath = (rnd() * 2 - 1);
        this.lp += 0.09 * (breath - this.lp); this.lp2 += 0.02 * (this.lp - this.lp2);
        s = (x * 0.17 + (this.lp - this.lp2) * 0.35) * this.env;
      }
      s *= g;
      out[i] += s; dl[i] += s * pl; dr[i] += s * pr;
    }
    // Voices end only once they have died away, so reuse never clicks.
    if (this.t > this.life) this.on = false;
  }
}

// More instruments: kinds 5 to 12. How often each is picked when several play together: [share of the high notes, share of the low ones].
const SHARE = { 0: [2, 1], 1: [2, 1], 2: [2, 0], 3: [1, 1], 5: [2, 1], 6: [2, 1], 7: [1, 1], 8: [1, 1], 9: [2, 1], 10: [1, 1], 11: [2, 1], 12: [1, 1] };
// Some only sound right in their own octaves. The note keeps its name and moves there: [lowest, highest].
const HOME = { 8: [52, 75], 9: [89, 100], 10: [91, 102], 11: [41, 57] };
const home = (kind, midi) => { const h = HOME[kind]; if (h) { while (midi < h[0]) midi += 12; while (midi > h[1]) midi -= 12; } return midi; };
const LEVEL = { 5: 0.45, 6: 1.1, 7: 1.15, 8: 0.5, 9: 0.6, 10: 0.2, 11: 0.75, 12: 0.42 };

class Extra {
  constructor(sr) { this.sr = sr; this.on = false; const a = () => new Float64Array(6); this.re = a(); this.im = a(); this.cr = a(); this.ci = a(); this.z = new Float64Array(4); }
  // A ringing partial: frequency, strength, seconds to fall to 37%.
  ring(k, f, amp, tau) { const w = TAU * f / this.sr, r = f < this.sr * 0.45 ? Math.exp(-1 / (tau * this.sr)) : 0; this.cr[k] = Math.cos(w) * r; this.ci[k] = Math.sin(w) * r; this.re[k] = r ? amp : 0; this.im[k] = 0; }
  start(kind, f, vel, light, rnd) {
    const sr = this.sr; this.on = true; this.kind = kind; this.t = 0; this.f = f; this.hard = vel; this.vel = vel * LEVEL[kind]; this.pan = 0.5 + (rnd() - 0.5) * 0.6;
    this.n = 0; this.z.fill(0); this.env = 0; this.nz = 0; this.lp = 0; this.a = 0; this.b = 0; this.p1 = rnd(); this.p2 = rnd(); this.p3 = 0;
    if (kind === 5) { this.ring(0, f, 1, 1.3 * Math.pow(330 / f, 0.25)); this.n = 1; this.att = 0.012; this.life = 7; }
    else if (kind === 6 || kind === 7) {                      // two saws and a sine below, through a 24 dB ladder filter. Light 45 is the filter at 40%.
      this.i1 = f * 1.0021 / sr; this.i2 = f * 0.9979 / sr; this.i3 = f * 0.5 / sr;
      this.fc = 20 * Math.pow(1000, 0.4 + (light - 0.45) * (light < 0.45 ? 0.25 : 0.4)) * Math.pow(f / 220, 0.85); this.vel *= Math.pow(10, (0.45 - light) * 0.45); this.k = kind === 6 ? 1.5 : 0.8; this.g = 0;
      this.dur = (1.2 + rnd() * 1.6) * sr; this.life = kind === 6 ? 6 : this.dur / sr + 5.5;
    } else if (kind === 8) {                                  // crystal bowl: almost pure, two close modes that beat, a faint shimmer above
      const beat = 0.5 + rnd() * 0.9; this.ring(0, f, 0.62, 4.2); this.ring(1, f + beat, 0.42, 3.8); this.ring(2, f * 2.79, 0.05 + light * 0.07, 1.5); this.ring(3, f * 2.79 + beat * 1.7, 0.03 + light * 0.05, 1.2); this.ring(4, f * 5.21, 0.01 + light * 0.03, 0.5);
      this.n = 5; this.att = 0.16; this.life = 13;
    } else if (kind === 9) {                                  // claves: one hard stick on another
      const g = f * (1 + (rnd() - 0.5) * 0.008); this.ring(0, g, 1, 0.019 + light * 0.012); this.ring(1, g * 1.52, 0.2, 0.008); this.ring(2, g * 2.71, 0.1 + light * 0.2, 0.004); this.n = 3; this.att = 0.0004; this.nz = 0.5; this.nd = Math.exp(-1 / (0.0009 * sr)); this.nc = 0.5; this.life = 0.35;
    } else if (kind === 10) {                                 // tingsha: two small cymbals, never quite in tune with each other
      const beat = 3 + rnd() * 4; this.ring(0, f, 0.55, 2.6); this.ring(1, f + beat, 0.5, 2.4); this.ring(2, f * 2.32, 0.1 + light * 0.14, 1); this.ring(3, f * 2.32 + beat * 1.6, 0.08 + light * 0.12, 0.9); this.ring(4, f * 1.49, 0.05, 0.25);
      this.n = 5; this.att = 0.0012; this.nz = 0.12; this.nd = Math.exp(-1 / (0.002 * sr)); this.nc = 0.6; this.life = 12;
    } else if (kind === 11) { this.tau = 0.2 + light * 0.14; this.ring(0, f * 2.42, 0.16 + light * 0.16, 0.05); this.ring(1, f * 4.1, 0.08 * light, 0.02); this.n = 2; this.att = 0.0015; this.nz = 0.5; this.nd = Math.exp(-1 / (0.004 * sr)); this.nc = 0.08; this.life = 2.2; }
    else { const w = TAU * (3600 + light * 1800 + rnd() * 500) / sr; this.c1 = 2 * 0.94 * Math.cos(w); this.c2 = -0.94 * 0.94; this.gap = 0.07 + rnd() * 0.05; this.life = 0.6; }  // seeds in a dry pod
    this.life *= sr;
  }
  render(out, dl, dr, n, rnd) {
    const { sr, kind, re, im, cr, ci, z } = this, pl = Math.cos(this.pan * 1.5708) * this.vel, pr = Math.sin(this.pan * 1.5708) * this.vel, fade = 0.25 * this.life, start = this.life - fade;
    for (let i = 0; i < n; i++) {
      const t = this.t++; let s = 0;
      if (kind === 6 || kind === 7) {
        if ((t & 15) === 0) {
          const q = t / sr, open = kind === 6 ? (0.6 + 2 * this.hard) * Math.exp(-q / 0.24) : 1.1 * (1 - Math.exp(-q / 1.1)) - 0.5; this.g = Math.tan(Math.PI * Math.min(0.42, this.fc * Math.pow(2, open) / sr)); this.g /= 1 + this.g;
        }
        if (kind === 6) this.env = (t < 0.004 * sr ? t / (0.004 * sr) : 1) * Math.exp(-t / (0.85 * sr)); else this.env += ((t < this.dur ? 1 : 0) - this.env) / ((t < this.dur ? 0.45 : 0.75) * sr);
        this.p1 += this.i1; if (this.p1 >= 1) this.p1 -= 1; this.p2 += this.i2; if (this.p2 >= 1) this.p2 -= 1; this.p3 += this.i3; if (this.p3 >= 1) this.p3 -= 1;
        const x = (saw(this.p1, this.i1) + saw(this.p2, this.i2)) * 0.4 + Math.sin(TAU * this.p3) * (kind === 6 ? 0.2 : 0.08), G = this.g, H = 1 - G;
        const S = H * (z[3] + G * (z[2] + G * (z[1] + G * z[0]))); let u = Math.tanh((x * (1 + this.k * 0.6) - this.k * S) / (1 + this.k * G * G * G * G));
        for (let q = 0; q < 4; q++) { const v = (u - z[q]) * G; u = v + z[q]; z[q] = u + v; }
        s = u * this.env;
      } else if (kind === 12) {                               // each grain that hits the shell rings it once
        const q = t / sr, e = 0.35 * Math.exp(-(((q - 0.02) / 0.014) ** 2)) + Math.exp(-(((q - 0.02 - this.gap) / 0.02) ** 2)) + 0.3 * (q > this.gap ? Math.exp(-(q - this.gap) / 0.05) : 0);
        const y = (rnd() < 0.03 ? (rnd() * 2 - 1) * e : 0) + this.c1 * this.a + this.c2 * this.b; this.b = this.a; this.a = y; s = y;
      } else {
        for (let k = 0; k < this.n; k++) { const a = re[k], b = im[k]; re[k] = a * cr[k] - b * ci[k]; im[k] = a * ci[k] + b * cr[k]; s += im[k]; }
        if (kind === 11) { this.p1 += this.f * (1 + 0.09 * Math.exp(-t / (0.018 * sr))) / sr; s += Math.sin(TAU * (this.p1 - this.p2)) * Math.exp(-t / (this.tau * sr)); }
        s *= kind === 8 ? 1 - Math.exp(-t / (this.att * sr)) : Math.min(1, t / (this.att * sr));
        if (this.nz > 1e-4) { this.nz *= this.nd; this.lp += this.nc * ((rnd() * 2 - 1) * this.nz - this.lp); s += this.lp; }
      }
      if (t > start) { const w = 1 - (t - start) / fade; s *= w > 0 ? w : 0; }
      out[i] += s * this.vel; dl[i] += s * pl; dr[i] += s * pr;
    }
    if (this.t > this.life) this.on = false;
  }
}
// A saw without the harsh edge of its jump (polyBLEP).
function saw(p, d) { let y = 2 * p - 1; if (p < d) { const x = p / d; y -= x + x - x * x - 1; } else if (p > 1 - d) { const x = (p - 1) / d; y -= x * x + x + x + 1; } return y; }

/* ---------- The engine ---------- */

class GardenEngine {
  constructor(sampleRate, seed) {
    const sr = this.sr = sampleRate;
    this.p = Object.assign({}, DEFAULTS);
    this.playing = false; this.auto = true; this.gate = 0;
    this.pos = 0;

    this.rlen = Math.ceil(sr * 12);
    this.stream = new Float32Array(this.rlen);
    this.rw = 0;                                 // absolute write position
    this.eb = 256;                               // analysis block
    this.elen = Math.ceil(this.rlen / this.eb);
    this.env = new Float32Array(this.elen);
    this.eacc = 0; this.ecnt = 0;

    this.voices = Array.from({ length: 9 }, () => new Voice(sr));
    this.pings = Array.from({ length: 10 }, () => ({ a: 0, b: 0, c1: 0, c2: 0, g: 0, pan: 0.5 }));
    this.mode = 0;                               // 0 instruments, 1 your own sound, 2 a file
    this.sounds = new Map(); this.current = 0; this.added = [];   // your sounds, the one in the sampler, those that play in Mixed
    this.extras = Array.from({ length: 28 }, () => new Extra(sr)); this.players([0, 1, 2, 3]);
    this.wet = 1; this.dry = 0;
    this.svoices = Array.from({ length: 12 }, () => ({ on: false }));
    this.file = null; this.leafAt = 0; this.nextLeaf = 0;
    this.fauna = Array.from({ length: 12 }, () => ({ on: false }));
    this.sines = Array.from({ length: 48 }, () => ({ on: false }));
    this.walk = { left: 0, deg: 0, dir: 1, gap: 2 };
    this.grains = Array.from({ length: 56 }, () => ({ on: false }));
    this.plants = []; this.nextId = 1; this.touches = new Map();
    this.queue = [];                             // future grains

    this.bs = 128;
    const mk = () => new Float32Array(this.bs);
    this.back = mk(); this.fl = mk(); this.fr = mk(); this.src = mk(); this.dl = mk(); this.dr = mk(); this.gl = mk(); this.gr = mk();

    this.clk = 1; this.clkPhase = 0; this.dip = 1; this.dipUntil = 0;
    this.dec = { l: 0, r: 0, pl: 0, pr: 0, fl: 0, fr: 0, gl: 0, gr: 0 };
    this.dlen = Math.ceil(sr * 2);
    this.del = [new Float32Array(this.dlen), new Float32Array(this.dlen)];
    this.dw = 0; this.dph = 0; this.dcur = [0, 0]; this.dprev = [0, 0]; this.dlp = [0, 0];
    this.dticks = 0;

    const k = sr / 48000;
    this.fdn = [1103, 1459, 1811, 2143, 2557, 2903, 3331, 3727].map(d => ({
      b: new Float32Array(Math.ceil(d * k) + 1), i: 0, lp: 0 }));
    this.fo = new Float64Array(8); this.fg = new Float64Array(8);
    this.pre = new Float32Array(Math.ceil(0.03 * sr)); this.prei = 0;

    this.wlen = Math.ceil(sr * 0.06);
    this.wow = [new Float32Array(this.wlen), new Float32Array(this.wlen)];
    this.wi = 0; this.wp1 = 0; this.wp2 = 0; this.wr = 0; this.wrt = 0;

    this.sklen = Math.ceil(sr * 0.4);
    this.sk = [new Float32Array(this.sklen), new Float32Array(this.sklen)];
    this.ski = 0; this.skip = null; this.drop = 1; this.dropT = 1; this.dropN = 0;
    this.hx = [0, 0]; this.hy = [0, 0]; this.sl = 0; this.sh = 0;
    this.hiss = 0; this.lev = 0;

    this.sm = { direct: this.p.direct, cycle: this.p.cycle, sway: this.p.sway, mist: this.p.mist, echo: this.p.echo, volume: this.p.volume, autumn: this.p.autumn, mistLast: this.p.mistLast };

    this.out = { env: [], notes: [], hits: [], dirty: true };
    this.colAcc = 0; this.colZ = 0; this.colN = 0; this.last = 0;
    this.rec = null; this.recOut = null; this.level = 0;

    this.step = -1; this.nextStep = 0; this.bar = 0;
    this.arcLen = 75; this.arcPos = 0;
    this.reseed(seed || 427);
  }

  /* ----- music ----- */

  reseed(seed) {
    this.seed = seed;
    this.rnd = rngFrom(seed);
    const r = this.rnd;
    this.prog = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)];
    this.prog2 = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)];
    this.motif = this.makeMotif();
    this.step = -1; this.bar = 0; this.arcPos = 0; this.nextStep = this.pos;
  }
  makeMotif() {
    const r = this.rnd, m = [];
    const n = 5 + Math.floor(r() * 4);
    let deg = Math.floor(r() * 3) * 2, s = 0;
    for (let i = 0; i < n; i++) {
      m.push({ s: s % 32, d: deg, v: 0.55 + r() * 0.4, w: i === 0 ? 0 : r() });
      s += [2, 3, 3, 4, 5, 6, 8][Math.floor(r() * 7)];
      deg = clamp(deg + [-2, -1, -1, 1, 1, 2, 3][Math.floor(r() * 7)], -3, 9);
    }
    return m;
  }
  degToMidi(deg) {
    const sc = SCALES[this.p.scale] || SCALES[0], n = sc.length;
    const oct = Math.floor(deg / n), i = ((deg % n) + n) % n;
    return 48 + this.p.root + Math.round(this.p.register * 2) * 12 + oct * 12 + sc[i];
  }
  // Which instruments play in Mixed.
  players(kinds) { const a = kinds.filter(k => SHARE[k]).sort((x, y) => x - y), l = j => a.flatMap(k => Array(SHARE[k][j]).fill(k)); this.mixed = a; this.high = l(0); this.low = l(1); if (!this.low.length) this.low = this.high; }
  note(midi, vel, kind) {
    const old = a => a.find(x => !x.on) || a.reduce((a, b) => (a.t > b.t ? a : b));
    let k = kind == null ? (this.mode === 1 && this.sounds.has(this.current) ? 100 + this.current : this.p.voice) : kind;
    if (k === 4 && this.added.length && (!this.mixed.length || this.rnd() < this.added.length / (this.added.length + Math.max(3, this.mixed.length - 1)))) k = 100 + this.added[Math.floor(this.rnd() * this.added.length)];
    if (k >= 100) { if (this.sounds.has(k - 100)) { this.playSample(k - 100, midi, vel); return; } k = 4; }
    if (k === 4) { const l = midi < 55 ? this.low : this.high; if (!l.length) return; k = l[Math.floor(this.rnd() * l.length)]; }
    if (k > 4) { midi = home(k, midi); old(this.extras).start(k, 440 * Math.pow(2, (midi - 69) / 12), vel, this.p.light, this.rnd); this.out.notes.push(midi, k); return; }
    old(this.voices).start(k, 440 * Math.pow(2, (midi - 69) / 12), vel, this.p.light, this.rnd);
    this.out.notes.push(midi, k);
  }
  ping() {                                       // one bit of gravel
    const r = this.rnd, q = this.pings[Math.floor(r() * this.pings.length)];
    const low = r() < 0.22;
    const f = low ? 90 + r() * 160 : 900 * Math.pow(7, r());
    const tau = low ? 0.018 + r() * 0.03 : 0.0008 + r() * r() * 0.012;
    const rad = Math.exp(-1 / (tau * this.sr)), w = TAU * f / this.sr;
    q.c1 = 2 * rad * Math.cos(w); q.c2 = -rad * rad; q.a = 0; q.b = 0;
    q.x = (low ? 0.05 : 0.22) * Math.pow(r(), 1.7) * Math.sin(w) * (low ? 9 : 3);
    q.pan = r();
  }

  // Your own sound, played at the speed that gives the wanted note.
  playSample(id, midi, vel) {
    const S = this.sounds.get(id), v = this.svoices.find(x => !x.on) || this.svoices.reduce((a, b) => (a.t > b.t ? a : b)), l = this.p.light;
    v.on = true; v.b = S.b; v.pos = 1; v.t = 0; v.rate = Math.pow(2, (midi - S.base) / 12) * S.sr / this.sr; v.vel = vel; v.pan = 0.25 + this.rnd() * 0.5;
    v.hold = S.hold * this.sr; v.fc = l >= 0.5 ? 1 : 1 - Math.exp(-TAU * 18000 * Math.pow(2, (l - 0.5) * 9) / this.sr); v.z = 0;
    this.out.notes.push(midi, 4);
  }
  renderSamples(n) {
    const src = this.src, dl = this.dl, dr = this.dr, rel = 0.16 * this.sr;
    for (const v of this.svoices) {
      if (!v.on) continue;
      const b = v.b, N = b.length, pl = Math.cos(v.pan * 1.5708), pr = Math.sin(v.pan * 1.5708);
      for (let i = 0; i < n; i++) {
        const k = Math.floor(v.pos); if (k >= N - 3) { v.on = false; break; }
        let s = herm(b[k - 1], b[k], b[k + 1], b[k + 2], v.pos - k), w = 1; v.pos += v.rate;
        if (v.t > v.hold) { w = 1 - (v.t - v.hold) / rel; if (w <= 0) { v.on = false; break; } w *= w; }
        v.t++; v.z += v.fc * (s - v.z); s = v.z * v.vel * w;
        src[i] += s; dl[i] += s * pl; dr[i] += s * pr;
      }
    }
  }

  // A file, poured into the stream. It only moves while the garden plays, and never jumps without a short fade.
  seek(to) { if (this.file) { this.file.to = clamp(Math.floor(to), 0, this.file.n - 1); this.file.done = false; } }
  renderFile(n) {
    const F = this.file; if (!F || this.mode !== 2 && F.g <= 0) return;
    const src = this.src, fl = this.fl, fr = this.fr, on = this.playing && this.mode === 2 && !F.done, k = F.gain / 32768;
    for (let i = 0; i < n; i++) {
      const go = on && F.to < 0 && !F.done && this.pos + i >= F.hold;
      F.g = go ? Math.min(1, F.g + 0.004) : Math.max(0, F.g - 0.004);
      if (F.to >= 0 && F.g <= 0) { F.i = F.to; F.to = -1; }
      if (F.g <= 0) continue;
      const l = F.l[F.i] * k * F.g, r = F.r[F.i] * k * F.g; src[i] += (l + r) * 0.5; fl[i] = l; fr[i] = r;
      if (++F.i >= F.n) { F.i = F.n - 1; if (F.loop && !(this.rec && this.rec.file)) F.i = F.start; else { F.done = true; F.g = 0; } }
    }
  }
  // Notes heard in the file become leaves, like the notes of the ensemble.
  leaf() {
    const b = Math.floor(this.rw / this.eb) - 1, E = k => this.env[((b + k) % this.elen + this.elen) % this.elen];
    if (!this.leafAt) { if (this.pos > this.nextLeaf && E(0) > 0.012 && E(0) > E(-4) * 1.3) { this.leafAt = this.rw + Math.floor(0.09 * this.sr); this.nextLeaf = this.pos + 0.42 * this.sr; } return; }
    if (this.rw < this.leafAt) return; this.leafAt = 0;
    const N = 4096 + Math.floor(0.012 * this.sr), t = this.ltmp || (this.ltmp = new Float32Array(N)), a = this.rw - N; if (a < 0) return;
    for (let i = 0; i < N; i++) t[i] = this.stream[(a + i) % this.rlen];
    const sp = this.spectrum(t, N); if (!sp) return;
    const f = sp.filter(x => x[0] > 60 && x[0] < 1600).sort((x, y) => y[1] - x[1])[0]; if (f) this.out.notes.push(Math.round(69 + 12 * Math.log2(f[0] / 440)), 4);
  }

  // Synthetic nature: drops, rustle and birds. No recordings anywhere.
  wild(kind, amp) {
    const r = this.rnd, sr = this.sr, q = this.fauna.find(x => !x.on); if (!q) return;
    q.on = true; q.kind = kind; q.t = 0; q.ph = 0; q.z = 0; q.z2 = 0; q.pan = 0.1 + r() * 0.8; q.amp = amp;
    if (kind === 0) { q.f = 350 + Math.pow(r(), 2) * 1500; q.n = (0.018 + r() * 0.06) * sr; q.up = 1.2 + r() * 1.6; }         // water drop
    else if (kind === 1) { q.n = (0.15 + r() * 0.5) * sr; q.c = 0.12 + r() * 0.4; q.g = 0; q.d = 0.004 + r() * 0.02; }          // leaves
    else { q.f = 2100 + r() * 2300; q.n = (0.05 + r() * 0.09) * sr; q.rep = 2 + Math.floor(r() * 5); q.up = (r() - 0.4) * 0.5; q.tr = r() < 0.4 ? 28 + r() * 30 : 0; q.gap = (0.03 + r() * 0.08) * sr; }  // bird
  }
  renderWild(n) {
    const sr = this.sr, src = this.src, dl = this.dl, dr = this.dr, r = this.rnd;
    for (const q of this.fauna) {
      if (!q.on) continue;
      const pl = 1 - q.pan * 0.8, pr = 0.2 + q.pan * 0.8;
      for (let i = 0; i < n; i++) {
        const f = q.t++ / q.n; let y = 0;
        if (q.kind === 1) {
          if (r() < q.d) q.g = r(); q.g *= 0.997;
          const w = r() * 2 - 1; q.z += q.c * (w - q.z); q.z2 += q.c * 0.4 * (q.z - q.z2);
          y = (q.z - q.z2) * q.g * Math.sin(Math.PI * Math.min(1, f)) * 0.6;
        } else if (f < 1) {
          const fr = q.kind === 0 ? q.f * Math.pow(q.up, f * 1.6) : q.f * (1 + q.up * f + (q.tr ? 0.06 * Math.sin(TAU * q.tr * q.t / sr) : 0));
          q.ph += TAU * fr / sr;
          y = Math.sin(q.ph) * (q.kind === 0 ? Math.exp(-4 * f) * Math.min(1, f * 14) * (1 - f) : Math.sin(Math.PI * f) * 0.35);
        }
        if (q.kind === 2 && q.t > q.n + q.gap) { q.t = 0; if (--q.rep <= 0) { q.on = false; break; } q.f *= 0.94 + r() * 0.14; }
        else if (q.kind !== 2 && f >= 1) { q.on = false; break; }
        y *= q.amp; src[i] += y; dl[i] += y * pl; dr[i] += y * pr;
      }
    }
  }

  tick() {                                       // one sixteenth
    const r = this.rnd, p = this.p;
    this.step++;
    const s32 = this.step % 32, s16 = this.step % 16;
    if (s16 === 0) { this.bar = Math.floor(this.step / 16); this.onBar(); }
    const arc = this.arcPos;
    const thin = this.rec && this.rec.len ? clamp((1 - arc) * 9, 0, 1) : 1;
    const prog = arc > 0.52 ? this.prog2 : this.prog;
    const chord = prog[Math.floor(this.bar / 2) % prog.length];

    const own = this.mode !== 2 || (this.file && this.file.along), dens = own ? p.rain * thin : 0;
    if (dens > 0.02) {
      for (const m of this.motif) {
        if (m.s === s32 && m.w <= dens * 1.15 && r() < 0.35 + dens * 0.75) {
          this.note(this.degToMidi(m.d + chord), m.v * (0.75 + r() * 0.3));
        }
      }
      if (s32 === 0 && r() < 0.4 + dens * 0.5) this.note(this.degToMidi(chord) - 12, 0.62);
      if (r() < Math.max(0, dens - 0.6) * 0.3) this.note(this.degToMidi(chord + 2 * Math.floor(r() * 5)) + 12, 0.35);
    }
    // Wandering arpeggio: a random walk over the chord tones, in short phrases with air between.
    const W = this.walk;
    if (W.left > 0 && this.step % W.gap === 0) {
      W.left--;
      if (r() < 0.86) this.note(this.degToMidi(chord + W.deg * 2) + 12, 0.24 + 0.3 * r() * (W.left > 2 ? 1 : 0.5));
      if (r() < 0.28) W.dir = -W.dir;
      W.deg += W.dir * (r() < 0.8 ? 1 : 2); if (W.deg > 5) { W.deg = 4; W.dir = -1; } if (W.deg < -2) { W.deg = -1; W.dir = 1; }
    } else if (W.left <= 0 && this.step % 4 === 0 && own && r() < p.wander * 0.22 * thin) {
      W.left = 5 + Math.floor(r() * 10); W.gap = r() < 0.6 ? 2 : r() < 0.6 ? 1 : 3; W.dir = r() < 0.5 ? 1 : -1; W.deg = Math.floor(r() * 4) - 1;
    }
    if (this.bar % 4 === 3 && s16 === 15) {      // the motif changes slowly
      const m = this.motif[Math.floor(r() * this.motif.length)];
      if (r() < 0.5) m.d = clamp(m.d + (r() < 0.5 ? -1 : 1), -3, 9); else m.s = Math.floor(r() * 32);
    }
    for (const e of this.plants) this.stepPlant(e);
  }

  onBar() {
    const r = this.rnd;
    if (!this.auto) return;
    // Self-seeding: an arc from sparse to dense and back.
    const a = this.arcPos;
    const target = a < 0.05 ? 1 : a < 0.14 ? 2 : a < 0.26 ? 3 : a < 0.4 ? 4 : a < 0.54 ? 5 : a < 0.74 ? 6 : a < 0.84 ? 4 : a < 0.92 ? 2 : 1;
    const free = this.plants.filter(e => !e.held);
    if (this.plants.length < target) this.addPlant(0.06 + r() * 0.7, this.pickV(), this.pickType(), false);
    else if (this.plants.length > target && free.length) this.removePlant(free[0].id);
    else if (free.length && r() < 0.55) {
      const e = free[Math.floor(r() * free.length)], x = r();
      if (x < 0.4) this.capture(e);
      else if (x < 0.6) { e.v = this.pickV(); }
      else if (x < 0.8) this.pattern(e);
      this.out.dirty = true;
    }
    if (a > 0.3 && a < 0.86 && r() < 0.16) {     // the stream slows for a while
      this.dip = r() < 0.6 ? 0.5 : 0.75;
      this.dipUntil = this.pos + this.stepLen() * (r() < 0.5 ? 4 : 8);
    }
  }
  pickV() { const x = [24, 12, 12, 7, 0, 0, 0, -12, -12][Math.floor(this.rnd() * 9)]; return (PITCHES.indexOf(x) + 0.5) / PITCHES.length; }
  pickType() { // preferably a species that is not growing already
    let k = 0; for (let i = 0; i < 4; i++) { k = [0, 0, 1, 2, 2, 3, 4, 5, 6, 6][Math.floor(this.rnd() * 10)]; if (!this.plants.some(e => e.type === k)) break; } return k;
  }
  pickLand() { let k; do k = this.pickType(); while (k === 3); return k; }   // no water lilies on dry land
  stepLen() { return 60 / this.p.tempo / 4 * this.sr; }

  /* ----- plants ----- */

  addPlant(u, v, type, held) {
    if (this.plants.length >= MAX_PLANTS) return null;
    const r = this.rnd;
    const e = {
      id: this.nextId++, u, v, type: type == null ? (held && Math.abs(v - 0.5) > 0.5 / PITCHES.length ? this.pickLand() : this.pickType()) : type, held: !!held,
      size: 0.5, level: 0.7, prob: 0.85, renew: 0.12, pan: 0.15 + r() * 0.7, mute: false,
      buf: new Float32Array(Math.ceil(this.sr * SNIP_SECONDS)), alt: new Float32Array(Math.ceil(this.sr * SNIP_SECONDS)), len: 0, norm: 1, wait: false, due: 0,
      off: 0, grow: held ? 0.35 : 0.08, bloom: 0, lfo: r() * TAU, lw: 0.03 + r() * 0.1, sp: null, len16: 16, pat: new Array(16).fill(0), at: 0, cloud: 0, cloudNext: 0, hue: r(),
    };
    this.pattern(e);
    this.plants.push(e); this.capture(e); this.out.dirty = true;
    return e;
  }
  removePlant(id) {
    const i = this.plants.findIndex(e => e.id === id);
    if (i >= 0) { this.plants.splice(i, 1); this.out.dirty = true; }
  }
  pattern(e) {
    const r = this.rnd;
    e.len16 = [5, 6, 7, 8, 9, 11, 12, 16][Math.floor(r() * 8)];
    let k;
    if (e.type === 3) k = 1; else if (e.type === 5) k = 2 + Math.floor(r() * 4); else k = 1 + Math.floor(r() * 3);
    const rot = Math.floor(r() * e.len16);
    e.pat.fill(0);
    for (let i = 0; i < k; i++) e.pat[(Math.floor(i * e.len16 / k) + rot) % e.len16] = 1;
    e.at = 0; this.out.dirty = true;
  }
  // Follow actions: the plant sprouts, blooms, then decides for itself what happens.
  live(e) {
    const r = this.rnd, v = this.p.growth;
    if (r() < e.renew) this.capture(e);
    if (e.grow < 1) { e.grow = Math.min(1, e.grow + 0.02 + v * v * 0.5 * (0.5 + r())); if (e.grow === 1) e.bloom = 3 + Math.floor(r() * 9); this.out.dirty = true; return; }
    if (v < 0.02 || --e.bloom > 0) return;
    e.bloom = 2 + Math.floor(r() * 8);
    if (e.held) { if (r() < v * 0.5) this.capture(e); return; }            // what you planted keeps its shape
    const x = r();
    if (x < 0.35) { e.grow = 0.15; this.capture(e); this.pattern(e); }     // reseeds itself
    else if (x < 0.55) e.grow = 0.5;                                       // is pruned
    else if (x < 0.75) { e.v = this.pickV(); e.grow = 0.7; }               // puts out a shoot at a new pitch
    else if (x < 0.88) this.pattern(e);
    this.out.dirty = true;
  }
  // The wind: one slow LFO per plant does the mixing.
  breath(e) { return 1 - this.p.wind * 0.85 * (0.5 + 0.5 * Math.sin(e.lfo + this.pos / this.sr * TAU * e.lw)); }

  semi(e) { return PITCHES[clamp(Math.floor(e.v * PITCHES.length), 0, PITCHES.length - 1)]; }

  // Take the cutting that lies at the plant's root in the stream right now.
  capture(e) {
    const sr = this.sr, mid = this.rw - e.u * RIVER_SECONDS * sr;
    const win = 0.6 * sr, b0 = Math.floor((mid - win) / this.eb), b1 = Math.floor((mid + win) / this.eb);
    const newest = Math.floor(this.rw / this.eb) - 2;
    let best = -1, bs = 0.0035;
    for (let b = b0; b <= Math.min(b1, newest); b++) {
      if (b < 4 || b * this.eb < this.rw - this.rlen + sr * 1.6) continue;
      const E = k => this.env[((b + k) % this.elen + this.elen) % this.elen];
      const rise = (E(0) + E(1) + E(2)) / 3 - (E(-1) + E(-2) + E(-3)) / 3 * 0.8;
      if (rise > bs) { bs = rise; best = b; }
    }
    if (best < 0) { e.wait = true; e.due = 0; this.out.dirty = true; return; }
    e.wait = false;
    this.grab(e, Math.max(0, best * this.eb - Math.floor(0.004 * sr)));
  }
  grab(e, at) {
    const sr = this.sr, avail = this.rw - at;
    if (avail < 0.4 * sr) { e.due = at + Math.ceil(0.4 * sr); e.dueAt = at; return; }
    e.due = 0;
    const old = e.buf; e.buf = e.alt; e.alt = old;       // grains already playing keep their cutting
    const n = Math.min(e.buf.length, Math.floor(avail));
    let pk = 0;
    for (let i = 0; i < n; i++) { const x = this.stream[(at + i) % this.rlen]; e.buf[i] = x; const a = Math.abs(x); if (a > pk) pk = a; }
    const f = Math.min(n, Math.floor(0.02 * sr));
    for (let i = 0; i < f; i++) e.buf[n - 1 - i] *= i / f;
    e.len = n; e.norm = Math.min(9, 0.42 / Math.max(pk, 0.01)); e.off = 0;
    e.wave = this.thumb(e.buf, n); e.sp = this.spectrum(e.buf, n); this.out.dirty = true;
  }
  // Spectral analysis of the cutting: its strongest partials, for the orchid.
  spectrum(b, n) {
    const N = 4096, re = this.fre || (this.fre = new Float64Array(N)), im = this.fim || (this.fim = new Float64Array(N)), o = Math.floor(0.012 * this.sr);
    for (let i = 0; i < N; i++) { re[i] = (o + i < n ? b[o + i] : 0) * (0.5 - 0.5 * Math.cos(TAU * i / N)); im[i] = 0; }
    fft(re, im);
    const M = k => re[k] * re[k] + im[k] * im[k], pk = [];
    for (let k = 4; k < 900; k++) { const m = M(k); if (m > M(k - 1) && m >= M(k + 1) && m > M(k - 2) && m > M(k + 2)) { const a = Math.sqrt(M(k - 1)), c = Math.sqrt(M(k + 1)), q = Math.sqrt(m); pk.push([(k + 0.5 * (a - c) / (a - 2 * q + c || 1)) * this.sr / N, q]); } }
    pk.sort((x, y) => y[1] - x[1]); const top = pk.slice(0, 12); if (!top.length || top[0][1] < 1e-6) return null;
    const mx = top[0][1]; return top.filter(x => x[1] > mx * 0.012).map(x => [x[0], Math.pow(x[1] / mx, 0.55)]).sort((x, y) => x[0] - y[0]);
  }
  thumb(b, n) {
    const out = [], k = 24;
    for (let i = 0; i < k; i++) { let m = 0; for (let j = Math.floor(i * n / k); j < (i + 1) * n / k; j += 7) m = Math.max(m, Math.abs(b[j] || 0)); out.push(Math.round(m * 1000) / 1000); }
    return out;
  }

  snipLen(e) { return 0.016 * Math.pow(42, clamp(this.p.cutting * 0.75 + e.size * 0.5 - 0.125, 0, 1)); } // 16–670 ms

  stepPlant(e) {
    const i = e.at % e.len16; e.at++;
    const r = this.rnd;
    if (i === 0 && e.at > 1) this.live(e);
    if (r() > 0.45 + 0.55 * e.grow) return;      // a young plant says less
    if (!e.pat[i] || e.mute || !e.len || r() > e.prob) return;
    const T = this.snipLen(e), st = this.stepLen(), late = (r() * 0.5) * this.p.swing * st;
    const rate = Math.pow(2, this.semi(e) / 12), t0 = this.pos + late, amp = e.level * (0.75 + r() * 0.3) * (0.5 + 0.5 * e.grow) * this.breath(e);
    if (r() < 0.25) e.off = Math.floor(r() * 4) / 4 * 0.5;
    const start = e.off * e.len * 0.6;
    const G = (dt, o) => this.queue.push(Object.assign({ t: t0 + dt, b: e.buf, n: e.len, pos: start, rate, dur: T, amp: amp * e.norm, pan: e.pan, env: 0, id: e.id, hp: 0, lp: 1, glide: 0 }, o));
    switch (e.type) {
      case 0: {
        G(0, {});
        if (r() < 0.35) G(st * (r() < 0.5 ? 2 : 1), { amp: amp * e.norm * 0.55, pan: 1 - e.pan });
        break;
      }
      case 1: {
        const k = [3, 4, 5, 6, 8][Math.floor(r() * 5)], gap = clamp(T * 0.45, 0.028, 0.16) * this.sr;
        const up = r() < 0.5;
        for (let j = 0; j < k; j++) {
          const f = j / k;
          G(gap * j, { dur: gap / this.sr * 0.92, amp: amp * e.norm * (up ? 0.3 + f * 0.7 : 1 - f * 0.75), pan: clamp(e.pan + (j % 2 ? 0.18 : -0.18), 0, 1), env: 2 });
        }
        break;
      }
      case 2: {
        const k = 4 + Math.floor(r() * 6);
        for (let j = 0; j < k; j++) {
          G(Math.floor(r() * 12) * st / 4 + r() * 200, {
            pos: r() * e.len * 0.7, dur: clamp(T * (0.12 + r() * 0.35), 0.01, 0.14),
            rate: rate * [1, 1, 2, 0.5, 1.5][Math.floor(r() * 5)] * (r() < 0.2 ? -1 : 1),
            amp: amp * e.norm * (0.25 + r() * 0.6), pan: r(), env: 1 });
        }
        break;
      }
      case 3: {
        e.cloud = t0 + (1.2 + T * 4) * this.sr; e.cloudStart = t0; e.cloudNext = t0; e.cloudPos = start + 0.05 * this.sr + r() * e.len * 0.3;
        break;
      }
      case 4: {
        const x = r(), d = T * 1.8;
        if (x < 0.45) G(0, { pos: Math.min(e.len - 2, start + d * this.sr * rate), rate: -rate, dur: d, env: 3 });
        else if (x < 0.75) G(0, { rate: rate, glide: -0.95, dur: d * 1.2, env: 0 });       // the tape stops
        else G(0, { rate: rate * 0.15, glide: 5.6, dur: d, env: 0 });                       // the tape starts
        break;
      }
      case 6: {                                  // orchid: the partials of the cutting open one by one
        if (!e.sp) break;
        const m = Math.pow(2, this.semi(e) / 12), sp = e.sp, up = r() < 0.65, gap = (0.03 + r() * 0.13) * this.sr * (0.4 + this.p.cutting), D = 0.7 + T * 3.5;
        for (let j = 0; j < sp.length; j++) {
          const f = sp[up ? j : sp.length - 1 - j], fr = f[0] * m; if (fr > 9000 || r() < 0.12) continue;
          const q = this.sines.find(x => !x.on); if (!q) break;
          q.on = true; q.ph = r() * TAU; q.w = TAU * fr * (1 + (r() - 0.5) * 0.005) / this.sr; q.d = Math.floor(late + gap * j); q.t = 0; q.n = D * (0.6 + r() * 0.8) * this.sr;
          q.a = amp * f[1] * 0.12 / (1 + fr / 2600); const pn = clamp(e.pan + (j / sp.length - 0.5) * 0.8, 0, 1); q.l = Math.cos(pn * 1.5708); q.r = Math.sin(pn * 1.5708);
        }
        this.out.hits.push(e.id, 1);
        break;
      }
      default: {
        G(0, { dur: 0.004 + r() * 0.012, rate: rate * (1 + Math.floor(r() * 3)), hp: 0.55, amp: amp * e.norm * 3, env: 2 });
        if (r() < 0.3) G(st * 0.5, { dur: 0.005, rate: rate * 3, hp: 0.6, amp: amp * e.norm * 1.8, env: 2, pan: 1 - e.pan });
      }
    }
  }
  fire(q) {
    let g = this.grains.find(x => !x.on);
    if (!g) return;
    g.on = true; g.b = q.b; g.n = q.n; g.ring = !!q.ring; g.pos = q.pos; g.rate = q.rate; g.g0 = q.glide || 0;
    g.len = Math.max(32, Math.floor(q.dur * this.sr)); g.i = 0; g.env = q.env; g.amp = q.amp;
    g.pl = Math.cos(q.pan * 1.5708); g.pr = Math.sin(q.pan * 1.5708); g.hp = q.hp || 0; g.z = 0;
    if (q.id) this.out.hits.push(q.id, Math.min(1, q.dur * 3 + 0.2));
  }

  // A finger in the water: grains straight from the stream for as long as you hold.
  touch(id, on, u, v) {
    if (!on) { this.touches.delete(id); return; }
    const t = this.touches.get(id) || { next: this.pos };
    t.u = u; t.v = v; this.touches.set(id, t);
  }

  /* ----- audio blocks ----- */

  process(L, R, n) {
    for (let o = 0; o < n; o += this.bs) this.block(L, R, o, Math.min(this.bs, n - o));
  }

  block(L, R, o, n) {
    const sr = this.sr, p = this.p, sm = this.sm, r = this.rnd;
    const src = this.src, dl = this.dl, dr = this.dr, gl = this.gl, gr = this.gr;
    this.fl.fill(0); this.fr.fill(0); src.fill(0); dl.fill(0); dr.fill(0); gl.fill(0); gr.fill(0);
    const kk = 1 - Math.exp(-n / (0.03 * sr));
    for (const k in sm) sm[k] += (p[k] - sm[k]) * kk;

    if (this.playing) {
      while (this.nextStep <= this.pos) {
        this.tick();
        const sw = this.step % 2 === 0 ? 1 + p.swing * 0.16 : 1 - p.swing * 0.16;
        this.nextStep = Math.max(this.nextStep, this.pos - this.stepLen()) + this.stepLen() * sw;
      }
      const secs = this.rec && this.rec.len ? this.rec.len / sr : this.arcLen;
      this.arcPos += n / sr / secs;
      if (this.rec && this.rec.len) this.arcPos = Math.min(1, this.arcPos);
      else if (this.arcPos >= 1) this.arcPos = 0.12;
      const dtb = n / sr, nat = this.mode !== 2 || (this.file && this.file.along) ? p.nature : 0;
      if (nat > 0.01) {
        if (r() < nat * nat * 6 * dtb) { this.ping(); if (r() < 0.3) this.ping(); }
        if (r() < nat * 16 * dtb) this.wild(0, nat * (0.02 + 0.05 * r() * r()));            // the brook babbles
        if (r() < nat * 0.5 * dtb) this.wild(0, 0.12 + r() * 0.16);                          // a distinct drop
        if (r() < nat * 0.45 * dtb) this.wild(1, 0.25 + r() * 0.4);
        if (r() < nat * nat * 0.28 * dtb) this.wild(2, 0.05 + r() * 0.08);
      }
    }

    // The source
    for (const v of this.voices) if (v.on) v.render(src, dl, dr, n, r);
    for (const v of this.extras) if (v.on) v.render(src, dl, dr, n, r);
    for (const q of this.pings) {
      if (!q.x && Math.abs(q.a) + Math.abs(q.b) < 1e-6) continue;
      const pl = 1 - q.pan * 0.8, pr = 0.2 + q.pan * 0.8;
      for (let i = 0; i < n; i++) {
        const y = q.x + q.c1 * q.a + q.c2 * q.b; q.x = 0; q.b = q.a; q.a = y;
        src[i] += y; dl[i] += y * pl; dr[i] += y * pr;
      }
    }

    this.renderWild(n);
    this.renderSamples(n);
    this.renderFile(n);

    // The stream: the source plus what flows back
    let z = 0;
    for (let i = 0; i < n; i++) {
      this.sl += 0.35 * (this.back[i] - this.sl); this.sh += 0.01 * (this.sl - this.sh);
      const x = src[i] + Math.tanh((this.sl - this.sh) * 1.4) * sm.cycle * 0.8;
      this.stream[this.rw % this.rlen] = x; this.rw++;
      const a = Math.abs(x);
      this.eacc += a; if (++this.ecnt >= this.eb) { this.env[(Math.floor(this.rw / this.eb) - 1 + this.elen) % this.elen] = this.eacc / this.eb; this.eacc = 0; this.ecnt = 0; }
      if (a > this.colAcc) this.colAcc = a;
      if ((x > 0) !== (z > 0)) this.colZ++; z = x;
    }
    this.colN += n;
    if (this.colN >= 1024) { this.out.env.push(this.colAcc, Math.min(1, this.colZ / 160)); this.colAcc = 0; this.colZ = 0; this.colN = 0; }

    if (this.mode === 2 && this.playing) this.leaf();

    // Plants waiting for sound
    for (const e of this.plants) {
      if (e.due && this.rw >= e.due) this.grab(e, e.dueAt);
      else if (e.wait) {
        const b = Math.floor(this.rw / this.eb) - 1, E = k => this.env[((b + k) % this.elen + this.elen) % this.elen];
        if (E(0) > 0.008 && E(0) > E(-3) * 1.5) { e.wait = false; this.grab(e, Math.max(0, (b - 1) * this.eb)); this.out.dirty = true; }
      }
      if (e.cloud > this.pos && !e.mute && e.type === 3) {
        while (e.cloudNext <= this.pos) {
          const f = (this.pos - e.cloudStart) / (e.cloud - e.cloudStart), w = Math.sin(Math.PI * clamp(f, 0, 1));
          this.queue.push({ t: this.pos, b: e.buf, n: e.len, pos: clamp(e.cloudPos + (r() - 0.5) * 0.05 * sr, 0, e.len - 1),
            rate: Math.pow(2, this.semi(e) / 12) * (r() < 0.16 ? 2 : 1) * (1 + (r() - 0.5) * 0.006), dur: 0.2 + r() * 0.12,
            amp: e.level * e.norm * 0.42 * w * (0.5 + 0.5 * e.grow) * this.breath(e), pan: clamp(e.pan + (r() - 0.5) * 0.7, 0, 1), env: 1, id: r() < 0.25 ? e.id : 0 });
          e.cloudNext = this.pos + (0.045 + r() * 0.03) * sr;
        }
      }
    }
    for (const t of this.touches.values()) {
      if (t.next <= this.pos) {
        const semi = HAND[clamp(Math.floor(t.v * HAND.length), 0, 7)], T = clamp(0.03 * Math.pow(14, p.cutting), 0.03, 0.4);
        const back = Math.max(T * 4.2, t.u * RIVER_SECONDS) * sr;
        this.queue.push({ t: this.pos, b: this.stream, n: this.rlen, ring: true, pos: this.rw - back, rate: Math.pow(2, semi / 12), dur: T, amp: 1.1, pan: 0.2 + r() * 0.6, env: 1, id: 0 });
        t.next = this.pos + T * 0.42 * sr;
      }
    }
    // Queued grains
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].t < this.pos + n) { this.fire(this.queue[i]); this.queue.splice(i, 1); }
    }

    // Stream speed: pitch and resolution go together
    if (this.dip !== 1 && this.pos > this.dipUntil) this.dip = 1;
    const ct = CLOCKS[clamp(Math.round(p.stream * (CLOCKS.length - 1)), 0, CLOCKS.length - 1)] * this.dip;
    this.clk += (ct - this.clk) * (1 - Math.exp(-n / (0.05 * sr)));
    const clk = this.clk;

    for (const g of this.grains) {
      if (!g.on) continue;
      const b = g.b, N = g.n, ln = g.len;
      for (let i = 0; i < n; i++) {
        if (g.i >= ln) { g.on = false; break; }
        const f = g.i / ln; g.i++;
        let P = g.pos, k = Math.floor(P); const fr = P - k;
        let s;
        if (g.ring) {
          const q = ((k % N) + N) % N, A = b[(q + N - 1) % N], B = b[q], C = b[(q + 1) % N], D = b[(q + 2) % N];
          s = herm(A, B, C, D, fr);
        } else {
          if (P < 1 || P >= N - 3) { g.on = false; break; }
          s = herm(b[k - 1], b[k], b[k + 1], b[k + 2], fr);
        }
        const rt = g.g0 ? g.rate * Math.max(0.02, 1 + g.g0 * f) : g.rate;
        g.pos = P + rt * clk;
        let w;
        if (g.env === 1) w = 0.5 - 0.5 * Math.cos(TAU * f);
        else if (g.env === 2) { w = Math.exp(-4.5 * f); if (g.i < 40) w *= g.i / 40; if (f > 0.9) w *= (1 - f) * 10; }
        else if (g.env === 3) { w = f * f; if (f > 0.96) w *= (1 - f) * 25; }
        else { const a = 140 / ln; w = f < a ? f / a : f > 0.7 ? (1 - f) / 0.3 : 1; }
        if (g.hp) { g.z += g.hp * (s - g.z); s -= g.z; }
        s *= w * g.amp;
        gl[i] += s * g.pl; gr[i] += s * g.pr;
      }
    }

    for (const q of this.sines) {
      if (!q.on) continue;
      for (let i = 0; i < n; i++) {
        if (q.d > 0) { q.d--; continue; }
        const f = q.t++ / q.n; if (f >= 1) { q.on = false; break; }
        q.ph += q.w * clk; const y = Math.sin(q.ph) * q.a * (f < 0.16 ? f / 0.16 : Math.pow(1 - (f - 0.16) / 0.84, 2.2));
        gl[i] += y * q.l; gr[i] += y * q.r;
      }
    }

    this.fx(L, R, o, n, clk);
    this.pos += n;
  }

  fx(L, R, o, n, clk) {
    const sr = this.sr, p = this.p, sm = this.sm, d = this.dec, r = this.rnd;
    const crush = clamp((1 - clk) * 2.2, 0, 1);
    const fclk = 38000 * Math.pow(clk, 1.15), inc = Math.min(1, fclk / sr), lpc = 1 - Math.exp(-TAU * Math.min(0.45, inc * 0.42));
    // The echo runs on the same clock: a slower stream gives a longer, grainier echo.
    const dinc = Math.min(1, inc * 0.9);
    const beat = 60 / p.tempo * 0.75 * sr * 0.71;           // a dotted eighth at full speed
    this.dticks += (Math.min(this.dlen - 4, beat) - this.dticks) * (this.dticks ? 0.01 : 1);
    const fb = 0.28 + sm.echo * 0.42;
    const rt = 0.9 + sm.mist * 5.5, damp = 0.32 - sm.mist * 0.08, F = this.fdn, fo = this.fo, fg = this.fg;
    const depth = sm.sway * sm.sway * 0.0052 * sr, base = 0.012 * sr;
    const near = (v, t) => (Math.abs(t - v) < 0.0005 ? t : v + (t - v) * 0.12), mx = clamp(p.mix, 0, 1), file = this.mode === 2;
    this.wet = near(this.wet, !file || mx >= 1 ? 1 : mx <= 0 ? 0 : Math.sin(mx * Math.PI / 2)); this.dry = near(this.dry, !file || mx >= 1 ? 0 : (mx <= 0 ? 1 : Math.cos(mx * Math.PI / 2)) * sm.volume * 1.25);
    const gateT = this.playing ? 1 : 0, slit = sm.autumn;

    if (slit > 0.02 && this.playing) {
      const s2 = slit * slit;
      if (this.dropN <= 0 && r() < s2 * 2.2 * n / sr) { this.dropN = (0.02 + r() * 0.12) * sr; this.dropT = r() * 0.4; }
      if (!this.skip && r() < s2 * 1.1 * n / sr) {
        const sl = Math.floor((0.035 + r() * 0.13) * sr);
        this.skip = { a: this.ski - sl, len: sl, i: 0, rep: 1 + Math.floor(r() * 3) };
      }
    }
    if (this.dropN > 0) { this.dropN -= n; if (this.dropN <= 0) this.dropT = 1; }

    for (let i = 0; i < n; i++) {
      this.gate += (gateT - this.gate) * 0.0006;
      // stream speed
      let x = this.gl[i] * 1.25, y = this.gr[i] * 1.25;
      if (crush > 0.001) {
        d.fl += lpc * (x - d.fl); d.fr += lpc * (y - d.fr); d.gl += lpc * (d.fl - d.gl); d.gr += lpc * (d.fr - d.gr);
        this.clkPhase += inc;
        if (this.clkPhase >= 1) { this.clkPhase -= 1; d.pl = d.l; d.pr = d.r; d.l = d.gl; d.r = d.gr; }
        const hl = d.pl + (d.l - d.pl) * Math.min(1, this.clkPhase * 1.6), hr = d.pr + (d.r - d.pr) * Math.min(1, this.clkPhase * 1.6);
        x += (hl - x) * crush; y += (hr - y) * crush;
      }
      const sx = this.dl[i] * sm.direct, sy = this.dr[i] * sm.direct;
      x *= this.gate; y *= this.gate;

      // echo, crossed
      this.dph += dinc;
      if (this.dph >= 1) {
        this.dph -= 1;
        this.dprev[0] = this.dcur[0]; this.dprev[1] = this.dcur[1];
        for (let c = 0; c < 2; c++) {
          let q = this.dw - this.dticks * (c ? 1 : 0.985); q = ((q % this.dlen) + this.dlen) % this.dlen;
          const k = Math.floor(q), f = q - k;
          this.dcur[c] = this.del[c][k] * (1 - f) + this.del[c][(k + 1) % this.dlen] * f;
        }
        this.dlp[0] += 0.42 * (this.dcur[1] - this.dlp[0]); this.dlp[1] += 0.42 * (this.dcur[0] - this.dlp[1]);
        this.del[0][this.dw] = Math.tanh((x + sx * 0.6) * 0.9 + this.dlp[0] * fb);
        this.del[1][this.dw] = Math.tanh((y + sy * 0.6) * 0.5 + this.dlp[1] * fb);
        this.dw = (this.dw + 1) % this.dlen;
      }
      const el = (this.dprev[0] + (this.dcur[0] - this.dprev[0]) * this.dph) * sm.echo, er = (this.dprev[1] + (this.dcur[1] - this.dprev[1]) * this.dph) * sm.echo;

      // mist: the room
      const pi = this.prei; const inn = this.pre[pi], last = sm.mistLast; let into = (x + y + (el + er) * 0.8 + (sx + sy) * 1.1) * 0.35; this.prei = (pi + 1) % this.pre.length;
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const q = F[k], v = q.b[q.i];
        q.lp += (1 - damp) * (v - q.lp);
        fo[k] = q.lp * fg[k]; sum += fo[k];
      }
      sum *= 0.25;
      let wl = 0, wr = 0;
      for (let k = 0; k < 8; k++) {
        const q = F[k]; q.b[q.i] = fo[k] - sum + (k & 1 ? -inn : inn) * 0.5; q.i = q.i + 1 >= q.b.length ? 0 : q.i + 1;
        if (k & 1) wr += fo[k] * (k & 2 ? 1 : -1); else wl += fo[k] * (k & 2 ? 1 : -1);
      }
      const wet = sm.mist * 0.85;
      let l = x + sx + el + wl * wet * (1 - last), rr = y + sy + er + wr * wet * (1 - last);
      this.back[i] = (x + y) * 0.35 + (el + er) * 0.35 + (wl + wr) * wet * 0.25;

      // sway: wow and flutter, as on tape
      this.wp1 += TAU * 0.55 / sr; this.wp2 += TAU * 5.3 / sr;
      if ((this.wi & 1023) === 0) this.wrt = r() * 2 - 1;
      this.wr += (this.wrt - this.wr) * 0.00012;
      const m = Math.sin(this.wp1) * 0.6 + this.wr * 1.6 + Math.sin(this.wp2) * 0.045;
      const wp = this.wi % this.wlen; this.wow[0][wp] = l; this.wow[1][wp] = rr;
      l = this.tap(this.wow[0], base + depth * (m + 2.3)); rr = this.tap(this.wow[1], base + depth * (m * 0.92 + 2.3) + sm.sway * 14);
      this.wi++;

      // autumn: dropouts and skips
      this.drop += (this.dropT - this.drop) * 0.004;
      l *= this.drop; rr *= this.drop;
      if (this.skip) {
        const S = this.skip, q = ((S.a + S.i) % this.sklen + this.sklen) % this.sklen;
        const f = S.i / S.len, w = Math.min(1, Math.min(f, 1 - f) * 14);
        l = this.sk[0][q] * w; rr = this.sk[1][q] * w;
        if (++S.i >= S.len) { S.i = 0; if (--S.rep <= 0) this.skip = null; }
      } else { const q = this.ski % this.sklen; this.sk[0][q] = l; this.sk[1][q] = rr; this.ski++; }
      const nz = (r() - 0.5); this.hiss += 0.35 * (nz - this.hiss);
      const hs = this.hiss * slit * slit * 0.02 * this.gate; l += hs; rr -= hs * 0.6;

      // Mist last: the room hears the dropouts and rings on through them. The pre-delay lets its input be written here.
      if (last > 0.0001) { into += ((l + rr) * 0.35 - into) * last; l += wl * wet * last; rr += wr * wet * last; }
      this.pre[pi] = into;

      // output stage
      const g = sm.volume * 3; l *= g; rr *= g;
      const hl = l - this.hx[0] + 0.9975 * this.hy[0]; this.hx[0] = l; this.hy[0] = hl;
      const hr = rr - this.hx[1] + 0.9975 * this.hy[1]; this.hx[1] = rr; this.hy[1] = hr;
      const e2 = hl * hl + hr * hr;                 // leveller: holds back the dense, lets the sparse through
      this.lev += (e2 - this.lev) * (e2 > this.lev ? 0.0008 : 0.00006);
      const gr2 = this.lev > 0.03 ? Math.pow(0.03 / this.lev, 0.36) : 1;
      l = soft(hl * gr2); rr = soft(hr * gr2);
      // Dry and wet: the file goes straight here, past everything above. Equal power in between.
      if (this.mode === 2 || this.wet !== 1) { l = lid(l * this.wet + this.fl[i] * this.dry); rr = lid(rr * this.wet + this.fr[i] * this.dry); }

      if (this.rec) {
        const R0 = this.rec, t = this.pos + i - R0.at;
        if (t >= 0) {
          let a = 1;
          if (R0.len) { const left = R0.len - t, fl = 5 * sr; if (left < fl) { a = Math.max(0, left / fl); a = a * a * (3 - 2 * a); } }
          if (R0.stop) { a *= Math.max(0, 1 - (R0.fade++) / (0.25 * sr)); }
          if (t < 240) a *= t / 240;
          l *= a; rr *= a;
          R0.l[R0.n] = l; R0.r[R0.n] = rr; R0.n++;
          if (R0.n === R0.l.length) this.flushRec();
          if ((R0.len && t + 1 >= R0.len) || (R0.stop && R0.fade >= 0.25 * sr)) this.endRec();
        }
      }
      L[o + i] = l; if (R) R[o + i] = rr;
      const al = Math.abs(l) > Math.abs(rr) ? Math.abs(l) : Math.abs(rr); if (al > this.level) this.level = al;
    }
    if (this.rtk !== rt) { this.rtk = rt; for (let k = 0; k < 8; k++) fg[k] = Math.pow(0.001, F[k].b.length / (rt * sr)); }
  }
  tap(b, dly) {
    let q = this.wi - dly; q = ((q % this.wlen) + this.wlen) % this.wlen;
    const k = Math.floor(q), f = q - k;
    return b[k] * (1 - f) + b[(k + 1) % this.wlen] * f;
  }

  /* ----- recording ----- */

  startRec(at, seconds, file) {
    if (this.rec) return;
    this.rec = { at: Math.max(at, this.pos), len: seconds ? Math.round(seconds * this.sr) : 0, file: !!file, n: 0, l: new Float32Array(4096), r: new Float32Array(4096), stop: false, fade: 0 };
    if (seconds) {                               // the postcard starts from the beginning
      this.arcPos = 0; this.step = -1; this.nextStep = this.rec.at;
      if (this.file && this.mode === 2) { this.seek(this.file.start); this.file.hold = this.rec.at; }
      if (this.auto) for (const e of this.plants.filter(q => !q.held).slice(1)) this.removePlant(e.id);
    }
    if (!this.playing) { this.playing = true; this.nextStep = this.rec.at; }
  }
  stopRec() { if (this.rec) this.rec.stop = true; }
  flushRec() {
    const q = this.rec; if (!q || !q.n) return;
    if (this.recOut) this.recOut(q.l.slice(0, q.n), q.r.slice(0, q.n), false);
    q.n = 0;
  }
  endRec() {
    const card = this.rec.len > 0; this.flushRec(); this.rec = null;
    if (card) { this.playing = false; this.queue.length = 0; for (const v of this.voices) v.on = false; for (const v of this.svoices) v.on = false; for (const v of this.extras) v.on = false; for (const q of this.sines) q.on = false; }
    if (this.recOut) this.recOut(null, null, true);
  }

  /* ----- messages from the interface ----- */

  message(m) {
    const e = m.id != null && this.plants.find(x => x.id === m.id);
    switch (m.k) {
      case 'param': if (m.name in this.p) this.p[m.name] = m.value; break;
      case 'params': Object.assign(this.p, m.values); break;
      case 'seed': this.reseed(m.seed); break;
      case 'play': this.playing = m.on; if (m.on) { this.nextStep = this.pos; if (this.file && this.file.done) this.seek(this.file.start); } else this.queue.length = 0; break;
      case 'auto': this.auto = m.on; break;
      case 'arc': this.arcLen = m.seconds || 75; break;
      case 'note': this.note(m.midi != null ? m.midi : this.degToMidi(m.deg), m.vel || 0.8); break;
      case 'mode': this.mode = m.mode; break;
      case 'sound': if (m.data) this.sounds.set(m.sound, { b: m.data, sr: m.sr, base: m.base, hold: m.hold }); else this.sounds.delete(m.sound); break;
      case 'use': this.current = m.current; this.added = m.added.slice(); if (m.mixed) this.players(m.mixed); break;
      case 'file': this.file = m.l ? { l: m.l, r: m.r, n: m.l.length, gain: m.gain, i: 0, start: 0, loop: m.loop, along: m.along, to: -1, g: 0, hold: 0, done: false } : null; break;
      case 'fileset': if (this.file) Object.assign(this.file, m.values); break;
      case 'seek': if (this.file) { this.file.start = clamp(Math.floor(m.at * this.sr), 0, this.file.n - 1); this.seek(this.file.start); } break;
      case 'touch': this.touch(m.tid, m.on, m.u, m.v); break;
      case 'add': { this.addPlant(m.u, m.v, m.type, true); break; }
      case 'remove': this.removePlant(m.id); break;
      case 'clear': this.plants.length = 0; this.out.dirty = true; break;
      case 'set': if (e) { Object.assign(e, m.values); e.held = true; if (m.values.pat) e.pat = m.values.pat.slice(); this.out.dirty = true; } break;
      case 'free': if (e) { e.held = false; this.out.dirty = true; } break;
      case 'capture': if (e) { e.held = true; this.capture(e); } break;
      case 'shuffle': if (e) { e.held = true; this.pattern(e); } break;
      case 'rec': this.startRec(m.at || this.pos, m.seconds, m.file); break;
      case 'recstop': this.stopRec(); break;
    }
  }
  snapshot() {
    const o = this.out, s = { env: o.env, notes: o.notes, hits: o.hits, level: this.level, arc: this.arcPos, step: this.step, clk: this.clk, playing: this.playing, pos: this.pos, file: this.file ? this.file.i / this.sr : 0,
      heads: this.plants.map(e => (e.at + e.len16 - 1) % e.len16) };
    if (o.dirty) s.plants = this.plants.map(e => ({ id: e.id, u: e.u, v: e.v, type: e.type, held: e.held, size: e.size, level: e.level, prob: e.prob, renew: e.renew, pan: e.pan, mute: e.mute, wait: e.wait || !e.len, grow: e.grow, parts: e.sp ? e.sp.length : 0, len16: e.len16, pat: e.pat.slice(), semi: this.semi(e), wave: e.wave || null }));
    this.out = { env: [], notes: [], hits: [], dirty: false }; this.level = 0;
    return s;
  }
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let L = 2; L <= n; L <<= 1) {
    const w = -TAU / L, H = L >> 1;
    for (let k = 0; k < H; k++) { const c = Math.cos(w * k), s = Math.sin(w * k); for (let i = k; i < n; i += L) { const a = re[i + H] * c - im[i + H] * s, b = re[i + H] * s + im[i + H] * c; re[i + H] = re[i] - a; im[i + H] = im[i] - b; re[i] += a; im[i] += b; } }
  }
}
function herm(a, b, c, d, t) {
  const c1 = (c - a) * 0.5, c2 = a - 2.5 * b + 2 * c - 0.5 * d, c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * t + c2) * t + c1) * t + b;
}
function lid(x) {                                // untouched up to 0.9, never above 1
  const a = Math.abs(x); return a <= 0.9 ? x : Math.sign(x) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
}
function soft(x) {                               // linear up to 0.6, soft ceiling at 0.97
  const a = Math.abs(x); if (a < 0.6) return x;
  return Math.sign(x) * (0.6 + 0.37 * Math.tanh((a - 0.6) / 0.37));
}

GardenEngine.TYPES = TYPES; GardenEngine.DEFAULTS = DEFAULTS; GardenEngine.SCALES = SCALES;
GardenEngine.CLOCKS = CLOCKS; GardenEngine.PITCHES = PITCHES; GardenEngine.RIVER_SECONDS = RIVER_SECONDS;
GardenEngine.MAX_PLANTS = MAX_PLANTS; GardenEngine.rngFrom = rngFrom; GardenEngine.seedling = seedling;
root.GardenEngine = GardenEngine;
if (typeof module !== 'undefined' && module.exports) module.exports = GardenEngine;

/* ---------- AudioWorklet ---------- */
if (typeof registerProcessor === 'function') {
  // The microphone, passed on in small pieces.
  registerProcessor('ear', class extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
    process(ins) {
      const x = ins[0] && ins[0][0];
      if (x) for (let i = 0; i < x.length; i++) { this.b[this.n++] = x[i]; if (this.n === 1024) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(1024); this.n = 0; } }
      return true;
    }
  });
  registerProcessor('garden', class extends AudioWorkletProcessor {
    constructor(opt) {
      super();
      this.e = new GardenEngine(sampleRate, opt.processorOptions && opt.processorOptions.seed);
      this.off = null; this.c = 0;
      this.e.recOut = (l, r, end) => end ? this.port.postMessage({ rec: 'end' }) : this.port.postMessage({ rec: 'data', l, r }, [l.buffer, r.buffer]);
      this.port.onmessage = ev => {
        const m = ev.data;
        if (m.k === 'rec' && m.time) m.at = this.e.pos + Math.max(0, Math.round((m.time - currentTime) * sampleRate));
        this.e.message(m);
      };
    }
    process(_, outs) {
      const o = outs[0];
      this.e.process(o[0], o[1], o[0].length);
      if (++this.c >= 12) { this.c = 0; this.port.postMessage({ s: this.e.snapshot() }); }
      return true;
    }
  });
}
})(typeof globalThis !== 'undefined' ? globalThis : this);
