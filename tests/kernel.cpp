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
  puts(bad ? "There are problems." : "All good."); return bad ? 1 : 0;
}
