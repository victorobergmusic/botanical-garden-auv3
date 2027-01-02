#include "Garden.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace garden {

static constexpr double PI = 3.141592653589793, TAU = PI * 2;
static const int SCALE_LEN[5] = { 5, 5, 7, 7, 5 };
static const int SCALES[5][7] = { { 0, 3, 5, 7, 10 }, { 0, 2, 4, 7, 9 }, { 0, 2, 3, 5, 7, 9, 10 }, { 0, 2, 4, 6, 7, 9, 11 }, { 0, 2, 5, 7, 9 } };
static const int PROGRESSIONS[5][4] = { { 0, 3, 1, 4 }, { 0, 2, 4, 3 }, { 0, 4, 0, 2 }, { 0, 1, 3, 1 }, { 0, 3, 0, 4 } };
static const int PITCHES[9] = { 24, 19, 12, 7, 0, -5, -12, -17, -24 };      // a plant's pitch by height
static const int HAND[8] = { 24, 19, 12, 7, 0, -5, -12, -24 };              // a finger in the water, across the stream
static const double CLOCKS[9] = { 1.0 / 8, 1.0 / 6, 1.0 / 4, 1.0 / 3, 3.0 / 8, 1.0 / 2, 2.0 / 3, 3.0 / 4, 1 };

const ParamInfo PARAMS[ParamCount] = {
  { "tempo", "Tempo", 40, 160, 76 }, { "root", "Key", 0, 11, 2 }, { "scale", "Scale", 0, 5, 0 }, { "voice", "Instrument", 0, 12, 4 },
  { "rain", "Rain", 0, 1, 0.5 }, { "register", "Register", 0, 1, 0.45 }, { "light", "Light", 0, 1, 0.45 }, { "nature", "Nature", 0, 1, 0.35 }, { "wander", "Wander", 0, 1, 0.4 }, { "direct", "Source level", 0, 1, 0.32 },
  { "cutting", "Cutting", 0, 1, 0.4 }, { "growth", "Growth", 0, 1, 0.4 }, { "wind", "Wind", 0, 1, 0.4 }, { "stream", "Stream", 0, 1, 1 }, { "cycle", "Cycle", 0, 1, 0.15 }, { "sway", "Sway", 0, 1, 0.25 }, { "mist", "Mist", 0, 1, 0.4 },
  { "echo", "Echo", 0, 1, 0.3 }, { "autumn", "Autumn", 0, 1, 0.12 }, { "volume", "Volume", 0, 1, 0.8 }, { "swing", "Swing", 0, 1, 0.2 }, { "mix", "Dry / wet", 0, 1, 0.5 }, { "mistLast", "Mist last", 0, 1, 0 }, { "input", "Input", 0, 4, 1 },
};

static inline double clamp(double x, double a, double b) { return x < a ? a : x > b ? b : x; }
static inline double jsround(double x) { return std::floor(x + 0.5); }
static inline double herm(double a, double b, double c, double d, double t) { const double c1 = (c - a) * 0.5, c2 = a - 2.5 * b + 2 * c - 0.5 * d, c3 = 0.5 * (d - a) + 1.5 * (b - c); return ((c3 * t + c2) * t + c1) * t + b; }
static inline double sgn(double x) { return x < 0 ? -1 : 1; }
static inline double lid(double x) { const double a = std::fabs(x); return a <= 0.9 ? x : sgn(x) * (0.9 + 0.1 * std::tanh((a - 0.9) / 0.1)); }
static inline double soft(double x) { const double a = std::fabs(x); return a < 0.6 ? x : sgn(x) * (0.6 + 0.37 * std::tanh((a - 0.6) / 0.37)); }
static inline double saw(double p, double d) { double y = 2 * p - 1; if (p < d) { const double x = p / d; y -= x + x - x * x - 1; } else if (p > 1 - d) { const double x = (p - 1) / d; y -= x * x + x + x + 1; } return y; }
template <int N> static inline int pick(const int (&a)[N], double r) { return a[(int)std::floor(r * N)]; }

/* ---------- chance ---------- */
// The web version multiplies in floating point, so large seeds are rounded. The same has to happen here.
// In two steps through memory: iPads can multiply and add in one go, which rounds once instead of twice and gives another garden.
void Rng::seed(double n) { volatile double m = n * 2654435761.0; double v = std::fmod(m + 1013904223.0, 4294967296.0); if (v < 0) v += 4294967296.0; s = (uint32_t)v; }
double Rng::operator()() {
  s += 0x6D2B79F5u; uint32_t t = s; t = (t ^ (t >> 15)) * (t | 1u); t ^= t + (t ^ (t >> 7)) * (t | 61u);
  return (t ^ (t >> 14)) / 4294967296.0;
}
// Random numbers are always drawn into variables, one statement each: C++ does not promise an order inside an expression.
void seedling(int seed, double* o) {
  Rng r; r.seed((double)(int32_t)((uint32_t)seed ^ 0x5bd1e995u)); auto x = [&](double a, double b) { return jsround((a + (b - a) * r()) * 100) / 100; };
  static const int V[7] = { 0, 1, 2, 3, 4, 4, 4 }; static const double G[5] = { 0, 0.5, 0.5, 0.5, 1 }, S[6] = { 1, 1, 1, 0.875, 0.75, 0.625 };
  o[Tempo] = jsround(x(56, 92)); o[Root] = std::floor(r() * 12); o[Scale] = std::floor(r() * 5); o[VoiceKind] = V[(int)std::floor(r() * 7)];
  o[Rain] = x(0.35, 0.65); o[Register] = G[(int)std::floor(r() * 5)]; o[Light] = x(0.25, 0.75); o[Nature] = x(0.2, 0.6); o[Wander] = x(0.15, 0.7); o[Direct] = x(0.2, 0.42);
  o[Cutting] = x(0.25, 0.62); o[Growth] = x(0.25, 0.65); o[Wind] = x(0.25, 0.7); o[Stream] = S[(int)std::floor(r() * 6)]; o[Cycle] = x(0.05, 0.4); o[Sway] = x(0.12, 0.45); o[Mist] = x(0.3, 0.65);
  o[Echo] = x(0.15, 0.5); o[Autumn] = x(0.03, 0.26); o[Swing] = x(0.05, 0.5);
}

/* ---------- piano, string, kalimba, flute ---------- */
void Voice::start(int kd_, double freq, double v, double tn, Rng& r) {
  on = true; kind = kd_; t = 0; vel = v; pan = 0.5 + (r() - 0.5) * 0.5; lp = 0; lp2 = 0; nz = 1; life = 6 * sr;
  if (kind == 0) {
    const double B = 0.0004, base = 1.5 * std::pow(220 / freq, 0.45);
    for (int k = 0; k < 6; k++) {
      const int n = k + 1; const double f = freq * n * std::sqrt(1 + B * n * n) * (k == 5 ? 1 : 1 + (r() - 0.5) * 0.0008), w = TAU * f / sr, tau = base / std::pow(n, 0.75) * (0.8 + tn * 0.5), q = f < sr * 0.45 ? std::exp(-1 / (tau * sr)) : 0;
      cr[k] = std::cos(w) * q; ci[k] = std::sin(w) * q; re[k] = 0; im[k] = 1; amp[k] = std::pow(0.24 + tn * 0.4, k) / (1 + k * 0.25);
    }
    life = base * 5 * sr;
  } else if (kind == 1) {
    const double len = std::min(sr / freq - 0.5, (double)ks.size() - 3); kl = (int)std::floor(len); kf = len - kl; kp = 0;
    const double c = 0.15 + tn * 0.6; double z = 0; const int pk = std::max(2, (int)std::floor(kl * 0.17));
    for (int i = 0; i <= kl; i++) { z += c * ((r() * 2 - 1) - z); ks[i] = (float)z; }
    for (int i = kl; i >= pk; i--) ks[i] = (float)((double)ks[i] - (double)ks[i - pk] * 0.7);
    kd = std::pow(0.001, 1 / (freq * (2.2 + tn * 2))); life = 4.5 * sr;
  } else if (kind == 2) {
    p1 = p2 = p3 = 0; w1 = TAU * freq / sr; w2 = TAU * freq * 5.43 / sr; w3 = TAU * freq * 2.004 / sr; e1 = e2 = 1;
    d1 = std::exp(-1 / (0.75 * std::pow(330 / freq, 0.4) * sr)); d2 = std::exp(-1 / (0.055 * sr)); ix = 0.35 + tn * 1.5; nz = 1; life = 6 * sr;
  } else {
    p1 = r() * TAU; p2 = r() * TAU; w1 = TAU * freq / sr; w2 = TAU * freq * 1.003 / sr; dur = (0.7 + r() * 1.1) * sr; env = 0; tone = tn; life = dur + 1.6 * sr;
  }
}
void Voice::render(float* out, float* dl, float* dr, int n, Rng& r) {
  const double pl = std::cos(pan * 1.5708), pr = std::sin(pan * 1.5708);
  for (int i = 0; i < n; i++) {
    double s = 0; const int64_t t0 = t++;
    if (kind == 0) {
      for (int k = 0; k < 6; k++) { const double a = re[k], b = im[k]; re[k] = a * cr[k] - b * ci[k]; im[k] = a * ci[k] + b * cr[k]; s += re[k] * amp[k]; }
      const double att = t0 < 0.006 * sr ? t0 / (0.006 * sr) : 1; nz *= 0.9986; lp += 0.06 * ((r() * 2 - 1) * nz - lp); s = s * 0.42 * att + lp * 0.35;
    } else if (kind == 1) {
      const double a = ks[kp], b = ks[(kp + 1) % (kl + 1)], y = (a * (1 - kf * 0.5 - 0.25) + b * (kf * 0.5 + 0.25)) * kd; ks[kp] = (float)y; kp = (kp + 1) % (kl + 1); s = a * 1.5;
    } else if (kind == 2) {
      p1 += w1; p2 += w2; p3 += w3; e1 *= d1; e2 *= d2; const double att = t0 < 40 ? t0 / 40.0 : 1; nz *= 0.996; lp += 0.12 * ((r() * 2 - 1) * nz - lp);
      s = lp * 0.3 + (std::sin(p1 + std::sin(p2) * ix * e2) * e1 + std::sin(p3) * 0.22 * e1 * e1) * 0.42 * att;
    } else {
      const double tgt = t0 < dur ? 1 : 0; env += (tgt - env) * (tgt ? 1 / (0.13 * sr) : 1 / (0.35 * sr)); p1 += w1; p2 += w2;
      const double x = std::sin(p1) + 0.33 * std::sin(p1 * 3) * tone + 0.5 * std::sin(p2 * 2) * tone + 0.7 * std::sin(p2), br = r() * 2 - 1;
      lp += 0.09 * (br - lp); lp2 += 0.02 * (lp - lp2); s = (x * 0.17 + (lp - lp2) * 0.35) * env;
    }
    s *= vel; out[i] = (float)(out[i] + s); dl[i] = (float)(dl[i] + s * pl); dr[i] = (float)(dr[i] + s * pr);
  }
  if (t > life) on = false;
}

/* ---------- sine, analog, pad, bowl, claves, tingsha, log drum, rattle ---------- */
static const int SHARE[13][2] = { { 2, 1 }, { 2, 1 }, { 2, 0 }, { 1, 1 }, { 0, 0 }, { 2, 1 }, { 2, 1 }, { 1, 1 }, { 1, 1 }, { 2, 1 }, { 1, 1 }, { 2, 1 }, { 1, 1 } };
static const double LEVEL[13] = { 0, 0, 0, 0, 0, 0.45, 1.1, 1.15, 0.5, 0.6, 0.2, 0.75, 0.42 };
static double home(int kind, double m) { static const int H[4][2] = { { 52, 75 }, { 89, 100 }, { 91, 102 }, { 41, 57 } }; if (kind >= 8 && kind <= 11) { const int* h = H[kind - 8]; while (m < h[0]) m += 12; while (m > h[1]) m -= 12; } return m; }

void Extra::ring(int q, double fq, double amp, double ta) { const double w = TAU * fq / sr, r = fq < sr * 0.45 ? std::exp(-1 / (ta * sr)) : 0; cr[q] = std::cos(w) * r; ci[q] = std::sin(w) * r; re[q] = r ? amp : 0; im[q] = 0; }
void Extra::start(int kd, double fq, double v, double light, Rng& r) {
  on = true; kind = kd; t = 0; f = fq; hard = v; vel = v * LEVEL[kd]; pan = 0.5 + (r() - 0.5) * 0.6;
  n = 0; z[0] = z[1] = z[2] = z[3] = 0; env = 0; nz = 0; lp = 0; a = 0; b = 0; p1 = r(); p2 = r(); p3 = 0;
  switch (kd) {
    case 5: ring(0, f, 1, 1.3 * std::pow(330 / f, 0.25)); n = 1; att = 0.012; life = 7; break;
    case 6: case 7:
      i1 = f * 1.0021 / sr; i2 = f * 0.9979 / sr; i3 = f * 0.5 / sr; fc = 20 * std::pow(1000, 0.4 + (light - 0.45) * (light < 0.45 ? 0.25 : 0.4)) * std::pow(f / 220, 0.85); vel *= std::pow(10, (0.45 - light) * 0.45); k = kd == 6 ? 1.5 : 0.8; g = 0;
      dur = (1.2 + r() * 1.6) * sr; life = kd == 6 ? 6 : dur / sr + 5.5; break;
    case 8: { const double beat = 0.5 + r() * 0.9; ring(0, f, 0.62, 4.2); ring(1, f + beat, 0.42, 3.8); ring(2, f * 2.79, 0.05 + light * 0.07, 1.5); ring(3, f * 2.79 + beat * 1.7, 0.03 + light * 0.05, 1.2); ring(4, f * 5.21, 0.01 + light * 0.03, 0.5); n = 5; att = 0.16; life = 13; break; }
    case 9: { const double q = f * (1 + (r() - 0.5) * 0.008); ring(0, q, 1, 0.019 + light * 0.012); ring(1, q * 1.52, 0.2, 0.008); ring(2, q * 2.71, 0.1 + light * 0.2, 0.004); n = 3; att = 0.0004; nz = 0.5; nd = std::exp(-1 / (0.0009 * sr)); nc = 0.5; life = 0.35; break; }
    case 10: { const double beat = 3 + r() * 4; ring(0, f, 0.55, 2.6); ring(1, f + beat, 0.5, 2.4); ring(2, f * 2.32, 0.1 + light * 0.14, 1); ring(3, f * 2.32 + beat * 1.6, 0.08 + light * 0.12, 0.9); ring(4, f * 1.49, 0.05, 0.25); n = 5; att = 0.0012; nz = 0.12; nd = std::exp(-1 / (0.002 * sr)); nc = 0.6; life = 12; break; }
    case 11: tau = 0.2 + light * 0.14; ring(0, f * 2.42, 0.16 + light * 0.16, 0.05); ring(1, f * 4.1, 0.08 * light, 0.02); n = 2; att = 0.0015; nz = 0.5; nd = std::exp(-1 / (0.004 * sr)); nc = 0.08; life = 2.2; break;
    default: { const double w = TAU * (3600 + light * 1800 + r() * 500) / sr; c1 = 2 * 0.94 * std::cos(w); c2 = -0.94 * 0.94; gap = 0.07 + r() * 0.05; life = 0.6; }
  }
  life *= sr;
}
void Extra::render(float* out, float* dl, float* dr, int cnt, Rng& r) {
  const double pl = std::cos(pan * 1.5708) * vel, pr = std::sin(pan * 1.5708) * vel, fade = 0.25 * life, begin = life - fade;
  for (int i = 0; i < cnt; i++) {
    const int64_t t0 = t++; double s = 0;
    if (kind == 6 || kind == 7) {
      if ((t0 & 15) == 0) { const double q = t0 / sr, open = kind == 6 ? (0.6 + 2 * hard) * std::exp(-q / 0.24) : 1.1 * (1 - std::exp(-q / 1.1)) - 0.5; g = std::tan(PI * std::min(0.42, fc * std::pow(2, open) / sr)); g /= 1 + g; }
      if (kind == 6) env = (t0 < 0.004 * sr ? t0 / (0.004 * sr) : 1) * std::exp(-t0 / (0.85 * sr)); else env += ((t0 < dur ? 1 : 0) - env) / ((t0 < dur ? 0.45 : 0.75) * sr);
      p1 += i1; if (p1 >= 1) p1 -= 1; p2 += i2; if (p2 >= 1) p2 -= 1; p3 += i3; if (p3 >= 1) p3 -= 1;
      const double x = (saw(p1, i1) + saw(p2, i2)) * 0.4 + std::sin(TAU * p3) * (kind == 6 ? 0.2 : 0.08), G = g, H = 1 - G, S = H * (z[3] + G * (z[2] + G * (z[1] + G * z[0])));
      double u = std::tanh((x * (1 + k * 0.6) - k * S) / (1 + k * G * G * G * G)); for (int q = 0; q < 4; q++) { const double v = (u - z[q]) * G; u = v + z[q]; z[q] = u + v; }
      s = u * env;
    } else if (kind == 12) {
      const double q = t0 / sr, q1 = (q - 0.02) / 0.014, q2 = (q - 0.02 - gap) / 0.02, e = 0.35 * std::exp(-(q1 * q1)) + std::exp(-(q2 * q2)) + 0.3 * (q > gap ? std::exp(-(q - gap) / 0.05) : 0);
      double x = 0; if (r() < 0.03) x = (r() * 2 - 1) * e; const double y = x + c1 * a + c2 * b; b = a; a = y; s = y;
    } else {
      for (int q = 0; q < n; q++) { const double a0 = re[q], b0 = im[q]; re[q] = a0 * cr[q] - b0 * ci[q]; im[q] = a0 * ci[q] + b0 * cr[q]; s += im[q]; }
      if (kind == 11) { p1 += f * (1 + 0.09 * std::exp(-t0 / (0.018 * sr))) / sr; s += std::sin(TAU * (p1 - p2)) * std::exp(-t0 / (tau * sr)); }
      s *= kind == 8 ? 1 - std::exp(-t0 / (att * sr)) : std::min(1.0, t0 / (att * sr));
      if (nz > 1e-4) { nz *= nd; lp += nc * ((r() * 2 - 1) * nz - lp); s += lp; }
    }
    if (t0 > begin) { const double w = 1 - (t0 - begin) / fade; s *= w > 0 ? w : 0; }
    out[i] = (float)(out[i] + s * vel); dl[i] = (float)(dl[i] + s * pl); dr[i] = (float)(dr[i] + s * pr);
  }
  if (t > life) on = false;
}

/* ---------- the engine ---------- */
Engine::Engine(double rate, int seed) : sr(rate) {
  for (int i = 0; i < ParamCount; i++) { p[i] = PARAMS[i].def; sm[i] = p[i]; }
  rlen = (int)std::ceil(sr * 12); stream.assign(rlen, 0); elen = (int)std::ceil((double)rlen / eb); envs.assign(elen, 0);
  snip = (int)std::ceil(sr * 1.4); cuttings.assign((size_t)snip * 2 * MAX_PLANTS * 2, 0);
  voices.resize(9); for (auto& v : voices) { v.sr = sr; v.ks.assign((size_t)std::ceil(sr / 30) + 4, 0); } extras.resize(28); for (auto& v : extras) v.sr = sr;
  queue.resize(2048);
  dlen = (int)std::ceil(sr * 2); del[0].assign(dlen, 0); del[1].assign(dlen, 0);
  static const int D[8] = { 1103, 1459, 1811, 2143, 2557, 2903, 3331, 3727 }; for (int i = 0; i < 8; i++) fdn[i].b.assign((size_t)std::ceil(D[i] * (sr / 48000)) + 1, 0);
  pre.assign((size_t)std::ceil(0.03 * sr), 0); wlen = (int)std::ceil(sr * 0.06); sklen = (int)std::ceil(sr * 0.4); for (int c = 0; c < 2; c++) { wow[c].assign(wlen, 0); sk[c].assign(sklen, 0); }
  ltmp.assign(4096 + (size_t)std::floor(0.012 * sr), 0); fre.assign(4096, 0); fim.assign(4096, 0); hann.resize(4096); for (int i = 0; i < 4096; i++) hann[i] = 0.5 - 0.5 * std::cos(TAU * i / 4096);
  tw.resize(4096 * 2); for (int L = 2, o = 0; L <= 4096; L <<= 1) { const double w = -TAU / L; for (int k = 0; k < L / 2; k++, o += 2) { tw[o] = std::cos(w * k); tw[o + 1] = std::sin(w * k); } }
  std::memset(back, 0, sizeof back);
  const int four[4] = { 0, 1, 2, 3 }; players(four, 4); reseed(seed ? seed : 427);
}
void Engine::process(const float* inL, const float* inR, float* outL, float* outR, int n) {
  for (int o = 0; o < n; o += BLOCK) block(inL ? inL + o : nullptr, inR ? inR + o : nullptr, outL + o, outR ? outR + o : nullptr, std::min(BLOCK, n - o));
}

/* ----- music ----- */
void Engine::reseed(int seed) {
  Rng& r = rnd; r.seed(seed); prog = PROGRESSIONS[(int)std::floor(r() * 5)]; prog2 = PROGRESSIONS[(int)std::floor(r() * 5)];
  static const int GAP[7] = { 2, 3, 3, 4, 5, 6, 8 }, MOVE[7] = { -2, -1, -1, 1, 1, 2, 3 };
  nMotif = 5 + (int)std::floor(r() * 4); int deg = (int)std::floor(r() * 3) * 2, s = 0;
  for (int i = 0; i < nMotif; i++) { const double v = 0.55 + r() * 0.4, w = i == 0 ? 0 : r(); motif[i] = { s % 32, deg, v, w }; s += pick(GAP, r()); deg = (int)clamp(deg + pick(MOVE, r()), -3, 9); }
  step = -1; bar = 0; arcPos = 0; nextStep = (double)pos;
}
void Engine::setPlaying(bool on) { playing = on; if (on) nextStep = (double)pos; else nQueue = 0; }
double Engine::degToMidi(double d) const {
  if (p[Scale] > 4.5) {                                      // a scale of few notes is pulled together, so that the melody keeps its range
    const int n = nOwn, k = (int)(n < 5 ? jsround(d * n / 5) : d), oct = (int)std::floor((double)k / n);
    return 48 + p[Root] + jsround(p[Register] * 2) * 12 + oct * 12 + own[((k % n) + n) % n];
  }
  const int s = (int)clamp(p[Scale], 0, 4), n = SCALE_LEN[s], deg = (int)d, oct = (int)std::floor((double)deg / n), i = ((deg % n) + n) % n;
  return 48 + p[Root] + jsround(p[Register] * 2) * 12 + oct * 12 + SCALES[s][i];
}
void Engine::ownScale(int bits) { nOwn = 0; for (int i = 0; i < 12; i++) if (i == 0 || (bits >> i & 1)) own[nOwn++] = i; }
void Engine::allow(int bits) {
  kinds = bits & 127 ? bits & 127 : 127; for (int i = nPlants - 1; i >= 0; i--) if (!plants[i].held && !(kinds >> plants[i].type & 1)) removePlant(plants[i].id);
}
void Engine::players(const int* kinds, int n) {
  nHigh = nLow = 0;
  for (int k = 0; k < 13; k++) { bool in = false; for (int i = 0; i < n; i++) in |= kinds[i] == k; if (!in) continue; for (int i = 0; i < SHARE[k][0]; i++) high[nHigh++] = k; for (int i = 0; i < SHARE[k][1]; i++) low[nLow++] = k; }
  if (!nLow) { nLow = nHigh; std::copy(high, high + nHigh, low); }
}
template <class T> static T& oldest(std::vector<T>& a) { for (auto& v : a) if (!v.on) return v; T* b = &a[0]; for (auto& v : a) if (!(b->t > v.t)) b = &v; return *b; }
void Engine::note(double midi, double vel, int kind) {
  int k = kind < 0 ? (int)p[VoiceKind] : kind;
  if (k == 4) { const bool lo = midi < 55; const int n = lo ? nLow : nHigh; if (!n) return; const int i = (int)std::floor(rnd() * n); k = lo ? low[i] : high[i]; }
  if (k > 4) { midi = home(k, midi); oldest(extras).start(std::min(k, 12), 440 * std::pow(2, (midi - 69) / 12), vel, p[Light], rnd); }
  else oldest(voices).start(k, 440 * std::pow(2, (midi - 69) / 12), vel, p[Light], rnd);
  heard(midi, k);
}
void Engine::ping() {
  Rng& r = rnd; Ping& q = pings[(int)std::floor(r() * 10)]; const bool lo = r() < 0.22; const double f = lo ? 90 + r() * 160 : 900 * std::pow(7, r());
  double tau; if (lo) tau = 0.018 + r() * 0.03; else { const double a = r(), b = r(); tau = 0.0008 + a * b * 0.012; }
  const double rad = std::exp(-1 / (tau * sr)), w = TAU * f / sr; q.c1 = 2 * rad * std::cos(w); q.c2 = -rad * rad; q.a = q.b = 0;
  q.x = (lo ? 0.05 : 0.22) * std::pow(r(), 1.7) * std::sin(w) * (lo ? 9 : 3); q.pan = r();
}
// Notes heard in the live sound become leaves, like the notes of the ensemble.
void Engine::leaf() {
  const int64_t b = rw / eb - 1;
  if (!leafAt) { if (pos > nextLeaf && env(b) > 0.012 && env(b) > env(b - 4) * 1.3) { leafAt = rw + (int64_t)std::floor(0.09 * sr); nextLeaf = pos + 0.42 * sr; } return; }
  if (rw < leafAt) return; leafAt = 0; const int N = (int)ltmp.size(); const int64_t a = rw - N; if (a < 0) return;
  for (int i = 0; i < N; i++) ltmp[i] = stream[(size_t)((a + i) % rlen)];
  Partial sp[12]; const int m = spectrum(ltmp.data(), N, sp); int best = -1; for (int i = 0; i < m; i++) if (sp[i].f > 60 && sp[i].f < 1600 && (best < 0 || sp[i].a > sp[best].a)) best = i;
  if (best >= 0) heard(jsround(69 + 12 * std::log2(sp[best].f / 440)), 4);
}
void Engine::wild(int kind, double amp) {
  Rng& r = rnd; Fauna* q = nullptr; for (auto& x : fauna) if (!x.on) { q = &x; break; } if (!q) return;
  q->on = true; q->kind = kind; q->t = 0; q->ph = q->z = q->z2 = 0; q->pan = 0.1 + r() * 0.8; q->amp = amp;
  if (kind == 0) { const double a = r(); q->f = 350 + a * a * 1500; q->n = (0.018 + r() * 0.06) * sr; q->up = 1.2 + r() * 1.6; }
  else if (kind == 1) { q->n = (0.15 + r() * 0.5) * sr; q->c = 0.12 + r() * 0.4; q->g = 0; q->d = 0.004 + r() * 0.02; }
  else { q->f = 2100 + r() * 2300; q->n = (0.05 + r() * 0.09) * sr; q->rep = 2 + (int)std::floor(r() * 5); q->up = (r() - 0.4) * 0.5; q->tr = 0; if (r() < 0.4) q->tr = 28 + r() * 30; q->gap = (0.03 + r() * 0.08) * sr; }
}
void Engine::renderWild(int n) {
  Rng& r = rnd;
  for (auto& q : fauna) {
    if (!q.on) continue; const double pl = 1 - q.pan * 0.8, pr = 0.2 + q.pan * 0.8;
    for (int i = 0; i < n; i++) {
      const double f = q.t++ / q.n; double y = 0;
      if (q.kind == 1) { if (r() < q.d) q.g = r(); q.g *= 0.997; const double w = r() * 2 - 1; q.z += q.c * (w - q.z); q.z2 += q.c * 0.4 * (q.z - q.z2); y = (q.z - q.z2) * q.g * std::sin(PI * std::min(1.0, f)) * 0.6; }
      else if (f < 1) { const double fq = q.kind == 0 ? q.f * std::pow(q.up, f * 1.6) : q.f * (1 + q.up * f + (q.tr ? 0.06 * std::sin(TAU * q.tr * q.t / sr) : 0)); q.ph += TAU * fq / sr; y = std::sin(q.ph) * (q.kind == 0 ? std::exp(-4 * f) * std::min(1.0, f * 14) * (1 - f) : std::sin(PI * f) * 0.35); }
      if (q.kind == 2 && q.t > q.n + q.gap) { q.t = 0; if (--q.rep <= 0) { q.on = false; break; } q.f *= 0.94 + r() * 0.14; } else if (q.kind != 2 && f >= 1) { q.on = false; break; }
      y *= q.amp; src[i] = (float)(src[i] + y); dl[i] = (float)(dl[i] + y * pl); dr[i] = (float)(dr[i] + y * pr);
    }
  }
}
void Engine::tick() {
  Rng& r = rnd; step++; const int s32 = step % 32, s16 = step % 16; if (s16 == 0) { bar = step / 16; onBar(); }
  const int* pg = arcPos > 0.52 ? prog2 : prog; const int chord = pg[(bar / 2) % 4]; const bool own = ensemble(); const double dens = own ? p[Rain] : 0;
  if (dens > 0.02) {
    for (int i = 0; i < nMotif; i++) { const MotifNote m = motif[i]; if (m.s == s32 && m.w <= dens * 1.15 && r() < 0.35 + dens * 0.75) note(degToMidi(m.d + chord), m.v * (0.75 + r() * 0.3)); }
    if (s32 == 0 && r() < 0.4 + dens * 0.5) note(degToMidi(chord) - 12, 0.62);
    if (r() < std::max(0.0, dens - 0.6) * 0.3) note(degToMidi(chord + 2 * std::floor(r() * 5)) + 12, 0.35);
  }
  auto& W = walk;
  if (W.left > 0 && step % W.gap == 0) {
    W.left--; if (r() < 0.86) note(degToMidi(chord + W.deg * 2) + 12, 0.24 + 0.3 * r() * (W.left > 2 ? 1 : 0.5));
    if (r() < 0.28) W.dir = -W.dir; W.deg += W.dir * (r() < 0.8 ? 1 : 2); if (W.deg > 5) { W.deg = 4; W.dir = -1; } if (W.deg < -2) { W.deg = -1; W.dir = 1; }
  } else if (W.left <= 0 && step % 4 == 0 && own && r() < p[Wander] * 0.22) {
    W.left = 5 + (int)std::floor(r() * 10); if (r() < 0.6) W.gap = 2; else W.gap = r() < 0.6 ? 1 : 3; W.dir = r() < 0.5 ? 1 : -1; W.deg = (int)std::floor(r() * 4) - 1;
  }
  if (bar % 4 == 3 && s16 == 15) { MotifNote& m = motif[(int)std::floor(r() * nMotif)]; if (r() < 0.5) m.d = (int)clamp(m.d + (r() < 0.5 ? -1 : 1), -3, 9); else m.s = (int)std::floor(r() * 32); }
  for (int i = 0; i < nPlants; i++) stepPlant(plants[i]);
}
void Engine::onBar() {
  if (!autoSeed) return; Rng& r = rnd; const double a = arcPos;
  const int target = a < 0.05 ? 1 : a < 0.14 ? 2 : a < 0.26 ? 3 : a < 0.4 ? 4 : a < 0.54 ? 5 : a < 0.74 ? 6 : a < 0.84 ? 4 : a < 0.92 ? 2 : 1;
  int fr_[MAX_PLANTS], nf = 0; for (int i = 0; i < nPlants; i++) if (!plants[i].held) fr_[nf++] = i;
  if (nPlants < target) { const double u = 0.06 + r() * 0.7, v = pickV(); const int t = pickType(); addPlant(u, v, t, false); }
  else if (nPlants > target && nf) removePlant(plants[fr_[0]].id);
  else if (nf && r() < 0.55) { Plant& e = plants[fr_[(int)std::floor(r() * nf)]]; const double x = r(); if (x < 0.4) capture(e); else if (x < 0.6) e.v = pickV(); else if (x < 0.8) pattern(e); ev.dirty = true; }
  if (a > 0.3 && a < 0.86 && r() < 0.16) { dip = r() < 0.6 ? 0.5 : 0.75; dipUntil = pos + stepLen() * (r() < 0.5 ? 4 : 8); }
}
double Engine::pickV() { static const int X[9] = { 0, 2, 2, 3, 4, 4, 4, 6, 6 }; return (X[(int)std::floor(rnd() * 9)] + 0.5) / 9; }
int Engine::pickType() { static const int A[10] = { 0, 0, 1, 2, 2, 3, 4, 5, 6, 6 }; int T[10], n = 0, k = 0; for (int t : A) if (kinds >> t & 1) T[n++] = t; for (int i = 0; i < 4; i++) { k = T[(int)std::floor(rnd() * n)]; bool has = false; for (int j = 0; j < nPlants; j++) has |= plants[j].type == k; if (!has) break; } return k; }
int Engine::pickLand() { if (kinds == 8) return 3; int k; do k = pickType(); while (k == 3); return k; }
// The host's position in quarter notes, at the start of the block that comes next. Steps are sixteenths, and every other
// one is late by the swing. Chords repeat after 128 steps, so that is how far a step number has to agree.
void Engine::follow(double q) {
  const double st = stepLen(), x = q * 4; if (!playing || x < -1e-6) return;
  auto at = [&](int64_t n) { return n + (n & 1 ? p[Swing] * 0.16 : 0); }; auto same = [](int64_t a, int64_t b) { return ((a - b) % 128 + 128) % 128 == 0; };
  int64_t n = std::max<int64_t>(0, (int64_t)std::floor(x) - 1); while (at(n) < x - 1e-6) n++;       // the next step to come
  if (nextStep <= pos && same(step + 2, n) && pos - nextStep < st * 0.5) return;                    // one is due this very moment: let it sound first
  if (same(step, n) && (at(n) - x) * st < 2) n++;                                                  // it has just sounded, a hair early
  if (!same(step + 1, n)) step = (int)(n % (1 << 24)) - 1;
  nextStep = pos + (at(n) - x) * st;
}

/* ----- plants ----- */
Plant* Engine::find(int id) { for (int i = 0; i < nPlants; i++) if (plants[i].id == id) return &plants[i]; return nullptr; }
int Engine::semitones(const Plant& e) const { return PITCHES[(int)clamp(std::floor(e.v * 9), 0, 8)]; }
double Engine::breath(const Plant& e) const { return 1 - p[Wind] * 0.85 * (0.5 + 0.5 * std::sin(e.lfo + pos / sr * TAU * e.lw)); }
double Engine::snipLen(const Plant& e) const { return 0.016 * std::pow(42, clamp(p[Cutting] * 0.75 + e.size * 0.5 - 0.125, 0, 1)); }
// Two buffers a plant. A pair that a sounding or waiting grain still reads is left alone.
int Engine::freeSlot() const {
  bool plant[MAX_PLANTS * 2]{}, busy[MAX_PLANTS * 2]{}; for (int i = 0; i < nPlants; i++) plant[plants[i].slot] = true;
  for (auto& g : grains) if (g.on && g.slot >= 0) busy[g.slot] = true; for (int i = 0; i < nQueue; i++) if (queue[i].slot >= 0) busy[queue[i].slot] = true;
  for (int i = 0; i < MAX_PLANTS * 2; i++) if (!plant[i] && !busy[i]) return i; for (int i = 0; i < MAX_PLANTS * 2; i++) if (!plant[i]) return i; return 0;
}
Plant* Engine::addPlant(double u, double v, int type, bool held) {
  if (nPlants >= MAX_PLANTS) return nullptr; Rng& r = rnd; Plant e; e.slot = freeSlot(); e.id = nextId++; e.u = u; e.v = v;
  e.type = type >= 0 ? type : held && std::fabs(v - 0.5) > 0.5 / 9 ? pickLand() : pickType(); e.held = held; e.pan = 0.15 + r() * 0.7; e.grow = held ? 0.35 : 0.08; e.lfo = r() * TAU; e.lw = 0.03 + r() * 0.1; r();
  pattern(e); plants[nPlants++] = e; Plant& q = plants[nPlants - 1]; capture(q); ev.dirty = true; return &q;
}
void Engine::removePlant(int id) { for (int i = 0; i < nPlants; i++) if (plants[i].id == id) { for (int j = i + 1; j < nPlants; j++) plants[j - 1] = plants[j]; nPlants--; ev.dirty = true; return; } }
void Engine::clearPlants() { nPlants = 0; ev.dirty = true; }
void Engine::pattern(Plant& e) {
  Rng& r = rnd; static const int L[8] = { 5, 6, 7, 8, 9, 11, 12, 16 }; e.len16 = pick(L, r());
  const int k = e.type == 3 ? 1 : e.type == 5 ? 2 + (int)std::floor(r() * 4) : 1 + (int)std::floor(r() * 3), rot = (int)std::floor(r() * e.len16);
  std::memset(e.pat, 0, sizeof e.pat); for (int i = 0; i < k; i++) e.pat[(i * e.len16 / k + rot) % e.len16] = 1; e.at = 0; ev.dirty = true;
}
void Engine::live(Plant& e) {
  Rng& r = rnd; const double v = p[Growth]; if (r() < e.renew) capture(e);
  if (e.grow < 1) { e.grow = std::min(1.0, e.grow + 0.02 + v * v * 0.5 * (0.5 + r())); if (e.grow == 1) e.bloom = 3 + (int)std::floor(r() * 9); ev.dirty = true; return; }
  if (v < 0.02 || --e.bloom > 0) return; e.bloom = 2 + (int)std::floor(r() * 8);
  if (e.held) { if (r() < v * 0.5) capture(e); return; }
  const double x = r(); if (x < 0.35) { e.grow = 0.15; capture(e); pattern(e); } else if (x < 0.55) e.grow = 0.5; else if (x < 0.75) { e.v = pickV(); e.grow = 0.7; } else if (x < 0.88) pattern(e); ev.dirty = true;
}
void Engine::capture(Plant& e) {
  const double mid = rw - e.u * RIVER_SECONDS * sr, win = 0.6 * sr; const int64_t b0 = (int64_t)std::floor((mid - win) / eb), b1 = (int64_t)std::floor((mid + win) / eb), newest = rw / eb - 2;
  int64_t best = -1; double bs = 0.0035;
  for (int64_t b = b0; b <= std::min(b1, newest); b++) { if (b < 4 || b * eb < rw - rlen + sr * 1.6) continue; const double rise = (env(b) + env(b + 1) + env(b + 2)) / 3 - (env(b - 1) + env(b - 2) + env(b - 3)) / 3 * 0.8; if (rise > bs) { bs = rise; best = b; } }
  if (best < 0) { e.wait = true; e.due = 0; ev.dirty = true; return; } e.wait = false; grab(e, std::max<int64_t>(0, best * eb - (int64_t)std::floor(0.004 * sr)));
}
void Engine::grab(Plant& e, int64_t at) {
  const int64_t avail = rw - at; if (avail < 0.4 * sr) { e.due = at + (int64_t)std::ceil(0.4 * sr); e.dueAt = at; return; }
  e.due = 0; e.side ^= 1; float* b = buffer(e); const int n = (int)std::min<int64_t>(snip, avail); double pk = 0;
  { const int o = (int)(at % rlen), m = std::min(n, rlen - o); std::memcpy(b, stream.data() + o, sizeof(float) * m); std::memcpy(b + m, stream.data(), sizeof(float) * (n - m)); }
  { float q = 0; for (int i = 0; i < n; i++) q = std::max(q, std::fabs(b[i])); pk = q; }
  const int f = std::min(n, (int)std::floor(0.02 * sr)); for (int i = 0; i < f; i++) b[n - 1 - i] = (float)(b[n - 1 - i] * ((double)i / f));
  e.len = n; e.norm = std::min(9.0, 0.42 / std::max(pk, 0.01)); e.off = 0;
  for (int i = 0; i < 24; i++) { float m = 0; for (int j = (int)((int64_t)i * n / 24); j < (int)((int64_t)(i + 1) * n / 24); j += 7) m = std::max(m, std::fabs(b[j])); e.wave[i] = m; }
  e.parts = spectrum(b, n, e.sp); ev.dirty = true;
}
// The strongest partials of a cutting, for the orchid and for naming notes.
int Engine::spectrum(const float* b, int n, Partial* out) {
  const int N = 4096, o = (int)std::floor(0.012 * sr); double* re = fre.data(); double* im = fim.data();
  for (int i = 0; i < N; i++) { re[i] = (o + i < n ? (double)b[o + i] : 0) * hann[i]; im[i] = 0; }
  for (int i = 1, j = 0; i < N; i++) { int q = N >> 1; for (; j & q; q >>= 1) j ^= q; j ^= q; if (i < j) { std::swap(re[i], re[j]); std::swap(im[i], im[j]); } }
  for (int L = 2, t = 0; L <= N; L <<= 1) { const int H = L >> 1; for (int k = 0; k < H; k++, t += 2) { const double c = tw[t], s = tw[t + 1]; for (int i = k; i < N; i += L) { const double a = re[i + H] * c - im[i + H] * s, d = re[i + H] * s + im[i + H] * c; re[i + H] = re[i] - a; im[i + H] = im[i] - d; re[i] += a; im[i] += d; } } }
  auto M = [&](int k) { return re[k] * re[k] + im[k] * im[k]; }; int c = 0;
  for (int k = 4; k < 900; k++) {
    const double m = M(k); if (!(m > M(k - 1) && m >= M(k + 1) && m > M(k - 2) && m > M(k + 2))) continue;
    const double a = std::sqrt(M(k - 1)), d = std::sqrt(M(k + 1)), q = std::sqrt(m); double den = a - 2 * q + d; if (den == 0) den = 1; if (c == 12 && q <= out[11].a) continue;
    int i = c < 12 ? c++ : 11; while (i > 0 && out[i - 1].a < q) { out[i] = out[i - 1]; i--; } out[i] = { (k + 0.5 * (a - d) / den) * sr / N, q };
  }
  if (!c || out[0].a < 1e-6) return 0; const double mx = out[0].a; int m = 0; for (int i = 0; i < c; i++) if (out[i].a > mx * 0.012) out[m++] = { out[i].f, std::pow(out[i].a / mx, 0.55) };
  std::sort(out, out + m, [](const Partial& x, const Partial& y) { return x.f < y.f; }); return m;
}
void Engine::stepPlant(Plant& e) {
  const int i = e.at % e.len16; e.at++; Rng& r = rnd; if (i == 0 && e.at > 1) live(e);
  if (r() > 0.45 + 0.55 * e.grow) return; if (!e.pat[i] || e.mute || !e.len || r() > e.prob) return;
  const double T = snipLen(e), st = stepLen(), late = (r() * 0.5) * p[Swing] * st, rate = std::pow(2, semitones(e) / 12.0), t0 = pos + late, amp = e.level * (0.75 + r() * 0.3) * (0.5 + 0.5 * e.grow) * breath(e);
  if (r() < 0.25) e.off = std::floor(r() * 4) / 4 * 0.5; const double start = e.off * e.len * 0.6;
  auto grain = [&](double dt) { return Queued{ t0 + dt, buffer(e), e.len, false, start, rate, T, amp * e.norm, e.pan, 0, e.id, 0, 0, e.slot }; };
  switch (e.type) {
    case 0: { push(grain(0)); if (r() < 0.35) { Queued q = grain(st * (r() < 0.5 ? 2 : 1)); q.amp = amp * e.norm * 0.55; q.pan = 1 - e.pan; push(q); } break; }
    case 1: { static const int K[5] = { 3, 4, 5, 6, 8 }; const int k = pick(K, r()); const double gap = clamp(T * 0.45, 0.028, 0.16) * sr; const bool up = r() < 0.5;
      for (int j = 0; j < k; j++) { const double f = (double)j / k; Queued q = grain(gap * j); q.dur = gap / sr * 0.92; q.amp = amp * e.norm * (up ? 0.3 + f * 0.7 : 1 - f * 0.75); q.pan = clamp(e.pan + (j % 2 ? 0.18 : -0.18), 0, 1); q.env = 2; push(q); } break; }
    case 2: { static const double M[5] = { 1, 1, 2, 0.5, 1.5 }; const int k = 4 + (int)std::floor(r() * 6);
      for (int j = 0; j < k; j++) { const double a = std::floor(r() * 12) * st / 4, b = r() * 200; Queued q = grain(a + b); q.pos = r() * e.len * 0.7; q.dur = clamp(T * (0.12 + r() * 0.35), 0.01, 0.14); const double m = M[(int)std::floor(r() * 5)]; q.rate = rate * m * (r() < 0.2 ? -1 : 1); q.amp = amp * e.norm * (0.25 + r() * 0.6); q.pan = r(); q.env = 1; push(q); } break; }
    case 3: e.cloud = t0 + (1.2 + T * 4) * sr; e.cloudStart = t0; e.cloudNext = t0; e.cloudPos = start + 0.05 * sr + r() * e.len * 0.3; break;
    case 4: { const double x = r(), d = T * 1.8; Queued q = grain(0); if (x < 0.45) { q.pos = std::min(e.len - 2.0, start + d * sr * rate); q.rate = -rate; q.dur = d; q.env = 3; } else if (x < 0.75) { q.glide = -0.95; q.dur = d * 1.2; } else { q.rate = rate * 0.15; q.glide = 5.6; q.dur = d; } push(q); break; }
    case 6: { if (!e.parts) break; const bool up = r() < 0.65; const double gap = (0.03 + r() * 0.13) * sr * (0.4 + p[Cutting]), D = 0.7 + T * 3.5;
      for (int j = 0; j < e.parts; j++) { const Partial f = e.sp[up ? j : e.parts - 1 - j]; const double fq = f.f * rate; if (fq > 9000 || r() < 0.12) continue; Sine* q = nullptr; for (auto& x : sines) if (!x.on) { q = &x; break; } if (!q) break;
        q->on = true; q->ph = r() * TAU; q->w = TAU * fq * (1 + (r() - 0.5) * 0.005) / sr; q->d = (int64_t)std::floor(late + gap * j); q->t = 0; q->n = D * (0.6 + r() * 0.8) * sr; q->a = amp * f.a * 0.12 / (1 + fq / 2600); const double pn = clamp(e.pan + ((double)j / e.parts - 0.5) * 0.8, 0, 1); q->l = std::cos(pn * 1.5708); q->r = std::sin(pn * 1.5708); }
      hit(e.id, 1); break; }
    default: { Queued q = grain(0); q.dur = 0.004 + r() * 0.012; q.rate = rate * (1 + std::floor(r() * 3)); q.hp = 0.55; q.amp = amp * e.norm * 3; q.env = 2; push(q);
      if (r() < 0.3) { Queued w = grain(st * 0.5); w.dur = 0.005; w.rate = rate * 3; w.hp = 0.6; w.amp = amp * e.norm * 1.8; w.env = 2; w.pan = 1 - e.pan; push(w); } }
  }
}
void Engine::fire(const Queued& q) {
  Grain* g = nullptr; for (auto& x : grains) if (!x.on) { g = &x; break; } if (!g) return;
  g->on = true; g->b = q.b; g->n = q.n; g->ring = q.ring; g->slot = q.slot; g->pos = q.pos; g->rate = q.rate; g->g0 = q.glide; g->len = std::max(32, (int)std::floor(q.dur * sr)); g->i = 0; g->env = q.env; g->amp = q.amp;
  g->pl = std::cos(q.pan * 1.5708); g->pr = std::sin(q.pan * 1.5708); g->hp = q.hp; g->z = 0; if (q.id) hit(q.id, std::min(1.0, q.dur * 3 + 0.2));
}
void Engine::touch(int id, bool on, double u, double v) {
  int k = 0; while (k < nTouches && touches[k].id != id) k++;
  if (!on) { if (k < nTouches) { for (int j = k + 1; j < nTouches; j++) touches[j - 1] = touches[j]; nTouches--; } return; }
  if (k == nTouches) { if (nTouches == 12) return; nTouches++; touches[k].id = id; touches[k].next = (double)pos; } touches[k].u = u; touches[k].v = v;
}

/* ----- audio ----- */
void Engine::block(const float* inL, const float* inR, float* L, float* R, int n) {
  Rng& r = rnd; const size_t bytes = sizeof(float) * BLOCK; for (float* b : { fl, fr, src, dl, dr, gl, gr }) std::memset(b, 0, bytes);
  if (mode == 2 && inL) { const double g = p[InputGain]; for (int i = 0; i < n; i++) { const double a = inL[i], b = inR ? inR[i] : a; fl[i] = (float)a; fr[i] = (float)b; src[i] = (float)((a + b) * 0.5 * g); } }
  const double kk = 1 - std::exp(-n / (0.03 * sr)); for (int k : { Direct, Cycle, Sway, Mist, Echo, Volume, Autumn, MistLast }) sm[k] += (p[k] - sm[k]) * kk;
  if (playing) {
    while (nextStep <= pos) { tick(); const double sw = step % 2 == 0 ? 1 + p[Swing] * 0.16 : 1 - p[Swing] * 0.16; nextStep = std::max(nextStep, pos - stepLen()) + stepLen() * sw; }
    arcPos += n / sr / arcLen; if (arcPos >= 1) arcPos = 0.12;
    const double dtb = n / sr, nat = ensemble() ? p[Nature] : 0;
    if (nat > 0.01) {
      if (r() < nat * nat * 6 * dtb) { ping(); if (r() < 0.3) ping(); }
      if (r() < nat * 16 * dtb) { const double a = r(), b = r(); wild(0, nat * (0.02 + 0.05 * a * b)); }
      if (r() < nat * 0.5 * dtb) wild(0, 0.12 + r() * 0.16); if (r() < nat * 0.45 * dtb) wild(1, 0.25 + r() * 0.4); if (r() < nat * nat * 0.28 * dtb) wild(2, 0.05 + r() * 0.08);
    }
  }
  for (auto& v : voices) if (v.on) v.render(src, dl, dr, n, r); for (auto& v : extras) if (v.on) v.render(src, dl, dr, n, r);
  for (auto& q : pings) { if (!q.x && std::fabs(q.a) + std::fabs(q.b) < 1e-6) continue; const double pl = 1 - q.pan * 0.8, pr = 0.2 + q.pan * 0.8; for (int i = 0; i < n; i++) { const double y = q.x + q.c1 * q.a + q.c2 * q.b; q.x = 0; q.b = q.a; q.a = y; src[i] = (float)(src[i] + y); dl[i] = (float)(dl[i] + y * pl); dr[i] = (float)(dr[i] + y * pr); } }
  renderWild(n);

  double z = 0;                                   // the stream: the source plus what flows back
  for (int i = 0; i < n; i++) {
    sl += 0.35 * (back[i] - sl); sh += 0.01 * (sl - sh); const double x = src[i] + std::tanh((sl - sh) * 1.4) * sm[Cycle] * 0.8; stream[(size_t)(rw % rlen)] = (float)x; rw++;
    const double a = std::fabs(x); eacc += a; if (++ecnt >= eb) { envs[(size_t)((rw / eb - 1 + elen) % elen)] = (float)(eacc / eb); eacc = 0; ecnt = 0; }
    if (a > colAcc) colAcc = a; if ((x > 0) != (z > 0)) colZ++; z = x;
  }
  colN += n; if (colN >= 1024) { if (ev.nEnv < 512) ev.env[ev.nEnv++] = { (float)colAcc, (float)std::min(1.0, colZ / 160.0) }; colAcc = 0; colZ = 0; colN = 0; }
  if (mode == 2 && playing) leaf();

  for (int k = 0; k < nPlants; k++) {
    Plant& e = plants[k];
    if (e.due && rw >= e.due) grab(e, e.dueAt); else if (e.wait) { const int64_t b = rw / eb - 1; if (env(b) > 0.008 && env(b) > env(b - 3) * 1.5) { e.wait = false; grab(e, std::max<int64_t>(0, (b - 1) * eb)); ev.dirty = true; } }
    if (e.cloud > pos && !e.mute && e.type == 3) while (e.cloudNext <= pos) {
      const double f = (pos - e.cloudStart) / (e.cloud - e.cloudStart), w = std::sin(PI * clamp(f, 0, 1)); Queued q{}; q.t = (double)pos; q.b = buffer(e); q.n = e.len; q.slot = e.slot; q.pos = clamp(e.cloudPos + (r() - 0.5) * 0.05 * sr, 0, e.len - 1);
      const double o = r() < 0.16 ? 2 : 1; q.rate = std::pow(2, semitones(e) / 12.0) * o * (1 + (r() - 0.5) * 0.006); q.dur = 0.2 + r() * 0.12; q.amp = e.level * e.norm * 0.42 * w * (0.5 + 0.5 * e.grow) * breath(e); q.pan = clamp(e.pan + (r() - 0.5) * 0.7, 0, 1); q.env = 1; q.id = r() < 0.25 ? e.id : 0; push(q); e.cloudNext = pos + (0.045 + r() * 0.03) * sr;
    }
  }
  for (int k = 0; k < nTouches; k++) { Touch& t = touches[k]; if (t.next > pos) continue; const int s = HAND[(int)clamp(std::floor(t.v * 8), 0, 7)]; const double T = clamp(0.03 * std::pow(14, p[Cutting]), 0.03, 0.4), bk = std::max(T * 4.2, t.u * RIVER_SECONDS) * sr; push({ (double)pos, stream.data(), rlen, true, rw - bk, std::pow(2, s / 12.0), T, 1.1, 0.2 + r() * 0.6, 1, 0, 0, 0, -1 }); t.next = pos + T * 0.42 * sr; }
  for (int i = nQueue - 1; i >= 0; i--) if (queue[i].t < pos + n) { fire(queue[i]); queue[i].t = -1e300; }
  { int m = 0; for (int i = 0; i < nQueue; i++) if (queue[i].t > -1e299) { if (m != i) queue[m] = queue[i]; m++; } nQueue = m; }

  if (dip != 1 && pos > dipUntil) dip = 1; const double ct = CLOCKS[(int)clamp(jsround(p[Stream] * 8), 0, 8)] * dip; clk += (ct - clk) * (1 - std::exp(-n / (0.05 * sr)));
  for (auto& g : grains) {
    if (!g.on) continue; const float* b = g.b; const int N = g.n, ln = g.len;
    for (int i = 0; i < n; i++) {
      if (g.i >= ln) { g.on = false; break; } const double f = (double)g.i / ln; g.i++; const double P = g.pos, fk = std::floor(P), t = P - fk; const int64_t k = (int64_t)fk; double s;
      if (g.ring) { const int64_t q = ((k % N) + N) % N; s = herm(b[(q + N - 1) % N], b[q], b[(q + 1) % N], b[(q + 2) % N], t); }
      else { if (P < 1 || P >= N - 3) { g.on = false; break; } s = herm(b[k - 1], b[k], b[k + 1], b[k + 2], t); }
      g.pos = P + (g.g0 ? g.rate * std::max(0.02, 1 + g.g0 * f) : g.rate) * clk; double w;
      if (g.env == 1) w = 0.5 - 0.5 * std::cos(TAU * f); else if (g.env == 2) { w = std::exp(-4.5 * f); if (g.i < 40) w *= g.i / 40.0; if (f > 0.9) w *= (1 - f) * 10; } else if (g.env == 3) { w = f * f; if (f > 0.96) w *= (1 - f) * 25; } else { const double a = 140.0 / ln; w = f < a ? f / a : f > 0.7 ? (1 - f) / 0.3 : 1; }
      if (g.hp) { g.z += g.hp * (s - g.z); s -= g.z; } s *= w * g.amp; gl[i] = (float)(gl[i] + s * g.pl); gr[i] = (float)(gr[i] + s * g.pr);
    }
  }
  for (auto& q : sines) { if (!q.on) continue; for (int i = 0; i < n; i++) { if (q.d > 0) { q.d--; continue; } const double f = q.t++ / q.n; if (f >= 1) { q.on = false; break; } q.ph += q.w * clk; const double y = std::sin(q.ph) * q.a * (f < 0.16 ? f / 0.16 : std::pow(1 - (f - 0.16) / 0.84, 2.2)); gl[i] = (float)(gl[i] + y * q.l); gr[i] = (float)(gr[i] + y * q.r); } }
  fx(L, R, n); pos += n;
}
double Engine::tap(const std::vector<float>& b, double dly) const { double q = std::fmod(std::fmod(wi - dly, wlen) + wlen, wlen); const int k = (int)std::floor(q); const double f = q - k; return b[k] * (1 - f) + b[(k + 1) % wlen] * f; }

void Engine::fx(float* L, float* R, int n) {
  Rng& r = rnd; auto& d = dec; const double crush = clamp((1 - clk) * 2.2, 0, 1), fclk = 38000 * std::pow(clk, 1.15), inc = std::min(1.0, fclk / sr), lpc = 1 - std::exp(-TAU * std::min(0.45, inc * 0.42)), dinc = std::min(1.0, inc * 0.9), beat = 60 / p[Tempo] * 0.75 * sr * 0.71;
  dticks += (std::min(dlen - 4.0, beat) - dticks) * (dticks ? 0.01 : 1);
  const double fb = 0.28 + sm[Echo] * 0.42, rt = 0.9 + sm[Mist] * 5.5, damp = 0.32 - sm[Mist] * 0.08, depth = sm[Sway] * sm[Sway] * 0.0052 * sr, base = 0.012 * sr, mx = clamp(p[Mix], 0, 1); const bool in = mode == 2;
  auto near = [](double v, double t) { return std::fabs(t - v) < 0.0005 ? t : v + (t - v) * 0.12; };
  wet = near(wet, !in || mx >= 1 ? 1 : mx <= 0 ? 0 : std::sin(mx * PI / 2)); dry = near(dry, !in || mx >= 1 ? 0 : (mx <= 0 ? 1 : std::cos(mx * PI / 2)) * dryGain);
  const double gateT = playing ? 1 : 0, slit = sm[Autumn];
  if (slit > 0.02 && playing) {
    const double s2 = slit * slit; if (dropN <= 0 && r() < s2 * 2.2 * n / sr) { dropN = (0.02 + r() * 0.12) * sr; dropT = r() * 0.4; }
    if (!skip.on && r() < s2 * 1.1 * n / sr) { const int s = (int)std::floor((0.035 + r() * 0.13) * sr); skip.on = true; skip.a = ski - s; skip.len = s; skip.i = 0; skip.rep = 1 + (int)std::floor(r() * 3); }
  }
  if (dropN > 0) { dropN -= n; if (dropN <= 0) dropT = 1; }
  for (int i = 0; i < n; i++) {
    gate += (gateT - gate) * 0.0006; double x = gl[i] * 1.25, y = gr[i] * 1.25;
    if (crush > 0.001) {
      d.fl += lpc * (x - d.fl); d.fr += lpc * (y - d.fr); d.gl += lpc * (d.fl - d.gl); d.gr += lpc * (d.fr - d.gr); clkPhase += inc; if (clkPhase >= 1) { clkPhase -= 1; d.pl = d.l; d.pr = d.r; d.l = d.gl; d.r = d.gr; }
      const double w = std::min(1.0, clkPhase * 1.6), hl = d.pl + (d.l - d.pl) * w, hr = d.pr + (d.r - d.pr) * w; x += (hl - x) * crush; y += (hr - y) * crush;
    }
    const double sx = dl[i] * sm[Direct], sy = dr[i] * sm[Direct]; x *= gate; y *= gate;
    dph += dinc;                                  // echo, crossed
    if (dph >= 1) {
      dph -= 1; dprev[0] = dcur[0]; dprev[1] = dcur[1];
      for (int c = 0; c < 2; c++) { const double q = std::fmod(std::fmod(dw - dticks * (c ? 1 : 0.985), dlen) + dlen, dlen); const int k = (int)std::floor(q); const double f = q - k; dcur[c] = del[c][k] * (1 - f) + del[c][(k + 1) % dlen] * f; }
      dlp[0] += 0.42 * (dcur[1] - dlp[0]); dlp[1] += 0.42 * (dcur[0] - dlp[1]); del[0][dw] = (float)std::tanh((x + sx * 0.6) * 0.9 + dlp[0] * fb); del[1][dw] = (float)std::tanh((y + sy * 0.6) * 0.5 + dlp[1] * fb); dw = (dw + 1) % dlen;
    }
    const double el = (dprev[0] + (dcur[0] - dprev[0]) * dph) * sm[Echo], er = (dprev[1] + (dcur[1] - dprev[1]) * dph) * sm[Echo];
    const int pi = prei; const double inn = pre[pi], last = sm[MistLast]; double into = (x + y + (el + er) * 0.8 + (sx + sy) * 1.1) * 0.35; prei = (pi + 1) % (int)pre.size(); double sum = 0;       // mist: the room
    for (int k = 0; k < 8; k++) { Room& q = fdn[k]; const double v = q.b[q.i]; q.lp += (1 - damp) * (v - q.lp); fo[k] = q.lp * fg[k]; sum += fo[k]; } sum *= 0.25; double wl = 0, wr_ = 0;
    for (int k = 0; k < 8; k++) { Room& q = fdn[k]; q.b[q.i] = (float)(fo[k] - sum + (k & 1 ? -inn : inn) * 0.5); q.i = q.i + 1 >= (int)q.b.size() ? 0 : q.i + 1; (k & 1 ? wr_ : wl) += fo[k] * (k & 2 ? 1 : -1); }
    const double mw = sm[Mist] * 0.85; double l = x + sx + el + wl * mw * (1 - last), rr = y + sy + er + wr_ * mw * (1 - last); back[i] = (float)((x + y) * 0.35 + (el + er) * 0.35 + (wl + wr_) * mw * 0.25);
    wp1 += TAU * 0.55 / sr; wp2 += TAU * 5.3 / sr; if ((wi & 1023) == 0) wrt = r() * 2 - 1; wr += (wrt - wr) * 0.00012;                                                                   // sway: wow and flutter
    const double m = std::sin(wp1) * 0.6 + wr * 1.6 + std::sin(wp2) * 0.045; const int wp = (int)(wi % wlen); wow[0][wp] = (float)l; wow[1][wp] = (float)rr; l = tap(wow[0], base + depth * (m + 2.3)); rr = tap(wow[1], base + depth * (m * 0.92 + 2.3) + sm[Sway] * 14); wi++;
    drop += (dropT - drop) * 0.004; l *= drop; rr *= drop;                                                                                                                                 // autumn: dropouts and skips
    if (skip.on) { const int q = (int)(((skip.a + skip.i) % sklen + sklen) % sklen); const double f = (double)skip.i / skip.len, w = std::min(1.0, std::min(f, 1 - f) * 14); l = sk[0][q] * w; rr = sk[1][q] * w; if (++skip.i >= skip.len) { skip.i = 0; if (--skip.rep <= 0) skip.on = false; } }
    else { const int q = (int)(ski % sklen); sk[0][q] = (float)l; sk[1][q] = (float)rr; ski++; }
    const double nz = r() - 0.5; hiss += 0.35 * (nz - hiss); const double hs = hiss * slit * slit * 0.02 * gate; l += hs; rr -= hs * 0.6;
    if (last > 0.0001) { into += ((l + rr) * 0.35 - into) * last; l += wl * mw * last; rr += wr_ * mw * last; } pre[pi] = (float)into;
    const double g = sm[Volume] * 3; l *= g; rr *= g; const double hl = l - hx[0] + 0.9975 * hy[0]; hx[0] = l; hy[0] = hl; const double hr = rr - hx[1] + 0.9975 * hy[1]; hx[1] = rr; hy[1] = hr;
    const double e2 = hl * hl + hr * hr; lev += (e2 - lev) * (e2 > lev ? 0.0008 : 0.00006); const double gn = lev > 0.03 ? std::pow(0.03 / lev, 0.36) : 1; l = soft(hl * gn); rr = soft(hr * gn);
    if (in || wet != 1) { l = l * wet + fl[i] * dry; rr = rr * wet + fr[i] * dry; if (wet > 0) { l = lid(l); rr = lid(rr); } }          // fully dry is the host's sound, untouched
    L[i] = (float)l; if (R) R[i] = (float)rr; const double al = std::max(std::fabs(l), std::fabs(rr)); if (al > ev.level) ev.level = (float)al;
  }
  if (rtk != rt) { rtk = rt; for (int k = 0; k < 8; k++) fg[k] = std::pow(0.001, fdn[k].b.size() / (rt * sr)); }
}

} // namespace garden
