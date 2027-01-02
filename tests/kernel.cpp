// What the plugin adds around the engine: how it starts, and whose tempo it keeps.
//   g++ -std=c++17 -O2 -Itests/shim tests/kernel.cpp engine/Garden.cpp -o kernel && ./kernel
#include "../plugin/Kernel.hpp"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
using namespace garden;
static int bad = 0; static void check(bool ok, const char* t) { printf("%s  %s\n", ok ? "good" : "FAIL", t); bad += !ok; }
// The steps taken in a minute while the host plays at a tempo.
static int steps(Kernel& k, double tempo) { std::vector<float> a(256, 0.f), l(256), r(256); k.prepare(48000); int was = k.engine->stepNow(), n = 0; for (int b = 0; b < 11250; b++) { k.process(a.data(), a.data(), l.data(), r.data(), 256, tempo, b * 256 / 48000. * tempo / 60); if (k.engine->stepNow() != was) { n++; was = k.engine->stepNow(); } } return n; }
int main() {
  char s[200]; double v[ParamCount]; for (int i = 0; i < ParamCount; i++) v[i] = PARAMS[i].def; seedling(338, v);
  for (bool instrument : { false, true }) {
    Kernel k(instrument); bool same = true; for (int i = 0; i < ParamCount; i++) same &= std::fabs(k.value[i] - v[i]) < 1e-6; snprintf(s, 200, "the %s starts with the climate of its seed: tempo %.0f, key %.0f, mist %.2f", instrument ? "instrument" : "effect", (double)k.value[Tempo], (double)k.value[Root], (double)k.value[Mist]); check(same, s);
    const int n = steps(k, 120), want = instrument ? 57 * 4 : 120 * 4; snprintf(s, 200, "  a host at 120: %d steps a minute, %d expected", n, want); check(std::abs(n - want) <= 2, s);
    if (instrument) { k.value[SyncParam] = 1; const int m = steps(k, 120); snprintf(s, 200, "  with Host tempo: %d steps a minute, 480 expected", m); check(std::abs(m - 480) <= 2, s); }
  }
  // The instrument in a playing host gives the same sound as the engine alone.
  Kernel k(true); k.prepare(48000); Engine e(48000, 427); for (int i = 0; i < ParamCount; i++) e.p[i] = (double)(float)v[i]; e.reseed(338); e.setPlaying(true); std::vector<float> l(256), r(256), L(256), R(256); double d = 0, pk = 0;
  for (int b = 0; b < 11250; b++) { k.process(nullptr, nullptr, l.data(), r.data(), 256, 133, b * 0.01); e.process(nullptr, nullptr, L.data(), R.data(), 256); e.drain(); for (int i = 0; i < 256; i++) { d = std::max(d, (double)std::fabs(l[i] - L[i])); pk = std::max(pk, (double)std::fabs(L[i])); } }
  snprintf(s, 200, "a minute of the instrument against the engine alone: largest difference %.1e of %.2f", d, pk); check(d < 1e-6 && pk > 0.1, s);
  // Which plants may grow.
  { const int masks[] = { 64, 127 & ~8, 8, 1 | 32, 0 }; for (int m : masks) { Kernel g(true); g.value[KindsParam] = (float)m; g.prepare(48000); int seen = 0, most = 0; for (int b = 0; b < 30000; b++) { if (b % 3000 == 1500 && g.engine->nPlants < 7) { Command c{ Command::Add }; c.x = 0.2; c.y = b % 6000 == 1500 ? 0.1 : 0.5; c.a = -1; g.send(c); } g.process(nullptr, nullptr, l.data(), r.data(), 256, 0, -1); for (int i = 0; i < g.engine->nPlants; i++) seen |= 1 << g.engine->plants[i].type; most = std::max(most, g.engine->nPlants); }
      snprintf(s, 200, "allowed %3d: grew %3d, at most %d plants at once", m, seen, most); const int ok = m ? m : 127; check((seen & ~ok) == 0 && seen && most > 3 && (ok != 127 || __builtin_popcount(seen) > 4), s); } }
  { Kernel g(true); g.prepare(48000); for (int b = 0; b < 8000; b++) g.process(nullptr, nullptr, l.data(), r.data(), 256, 0, -1); const int before = g.engine->nPlants; Command c{ Command::Add }; c.x = 0.3; c.y = 0.5; c.a = 1; g.send(c); g.process(nullptr, nullptr, l.data(), r.data(), 256, 0, -1); g.value[KindsParam] = 64; g.process(nullptr, nullptr, l.data(), r.data(), 256, 0, -1); int wrong = 0, mine = 0; for (int i = 0; i < g.engine->nPlants; i++) { const Plant& q = g.engine->plants[i]; if (q.held) mine++; else wrong += q.type != 6; }
    snprintf(s, 200, "only orchids, in a garden of %d: wild plants of other kinds leave (%d left), the one placed by hand stays (%d)", before, wrong, mine); check(before > 1 && !wrong && mine == 1, s); }
  // A scale of your own: every note of the ensemble is in it, and the melody keeps to the range it has in the other scales.
  { const int masks[] = { 1, 1 | 128, 0x421, 0x4A9, 0xAB5, 0xFFF, 0x0C3, 0, 0xB7D }; double lo0 = 200, hi0 = 0; for (int q = -1; q < 9; q++) { int all = 0, in = 0, n = 0; double lo = 200, hi = 0; const int m = q < 0 ? 0x4A9 : masks[q], real = m ? m | 1 : 0x4A9;
      for (int seed : { 338, 12, 77, 901 }) { Engine g(48000, 427); seedling(seed, g.p); g.reseed(seed); g.p[Scale] = q < 0 ? 0 : 5; g.p[Root] = 4; g.p[Register] = 0.5; g.p[VoiceKind] = 0; g.p[Rain] = 1; g.p[Wander] = 1; g.ownScale(real); g.setPlaying(true); for (int b = 0; b < 11250; b++) { g.process(nullptr, nullptr, l.data(), r.data(), 256); for (int i = 0; i < g.ev.nNotes; i++) { const int k = g.ev.notes[i].midi, pc = ((k - 4) % 12 + 12) % 12; n++; in += real >> pc & 1; all |= 1 << pc; lo = std::min(lo, (double)k); hi = std::max(hi, (double)k); } g.drain(); } }
      if (q < 0) { lo0 = lo; hi0 = hi; } snprintf(s, 200, "%s %03X: %d notes, all in it, %d of its %d notes used, from %.0f to %.0f", q < 0 ? "minor pentatonic" : "your own scale", m, n, __builtin_popcount(all), __builtin_popcount(real), lo, hi); check(n > 100 && in == n && lo >= lo0 - 12 && hi <= hi0 + 12 && all == real, s); } }
  puts(bad ? "There are problems." : "All good."); return bad ? 1 : 0;
}
