// What a host does to a plugin: other sample rates, odd block sizes, shared buffers, a moving transport.
#include "../engine/Garden.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
using namespace garden; static int bad = 0; static void check(bool ok, const char* what) { printf("%s  %s\n", ok ? "ok" : "FAILED", what); if (!ok) bad++; }
static double tone(int64_t i, double sr) { const double t = i / sr, k = std::fmod(t, 0.5); return 0.3 * std::exp(-k * 5) * std::sin(6.283185307 * 220 * (1 + (int)(t * 2) % 3 * 0.5) * t); }
int main() {
  char s[200];
  for (double sr : { 44100., 48000., 96000. }) for (int block : { 64, 256, 333, 1024 }) {
    Engine e(sr, 338); e.mode = 2; e.p[Mix] = 0.6; e.p[Autumn] = 0.6; e.p[MistLast] = 1; e.setPlaying(true); std::vector<float> l(block), r(block); double pk = 0; bool finite = true; int64_t t = 0; int hits = 0;
    for (; t < sr * 30; t += block) { for (int i = 0; i < block; i++) l[i] = r[i] = (float)tone(t + i, sr); e.process(l.data(), r.data(), l.data(), r.data(), block); for (int i = 0; i < block; i++) { finite &= std::isfinite(l[i]) && std::isfinite(r[i]); pk = std::max(pk, (double)std::max(std::fabs(l[i]), std::fabs(r[i]))); } hits += e.ev.nHits; e.drain(); }
    snprintf(s, 200, "%.0f Hz, blocks of %d: peak %.2f, %d grains", sr, block, pk, hits); check(finite && pk > 0.05 && pk <= 1 && hits > 50, s);
  }
  { Engine e(48000, 5); e.mode = 2; e.p[Mix] = 0; e.setPlaying(true); std::vector<float> a(512), b(512), l(512), r(512); double d = 0; for (int k = 0; k < 2000; k++) { for (int i = 0; i < 512; i++) { a[i] = (float)(1.7 * tone(k * 512 + i, 48000)); b[i] = -a[i] * 0.5f; } e.process(a.data(), b.data(), l.data(), r.data(), 512); if (k > 20) for (int i = 0; i < 512; i++) d = std::max(d, (double)std::max(std::fabs(l[i] - a[i]), std::fabs(r[i] - b[i]))); e.drain(); } snprintf(s, 200, "fully dry is the host's sound, difference %g", d); check(d == 0, s); }
  { Engine e(48000, 5); e.mode = 2; e.p[Mix] = 1; e.setPlaying(true); std::vector<float> z(512, 0), l(512), r(512); double pk = 0; for (int k = 0; k < 3000; k++) { e.process(z.data(), z.data(), l.data(), r.data(), 512); if (k > 100) for (float x : l) pk = std::max(pk, (double)std::fabs(x)); e.drain(); } snprintf(s, 200, "silence in, near silence out: %.1f dB", 20 * std::log10(pk + 1e-12)); check(pk < 0.003, s); }
  // As an instrument: the ensemble by itself, then resting, then notes from a keyboard.
  { Engine e(48000, 338); e.autoSeed = false; e.setPlaying(true); std::vector<float> l(256), r(256); double own = 0, rest = 0, keys = 0; int a = 0, b = 0, c = 0;
    for (int k = 0; k < 6500; k++) { const double t = k * 256 / 48000.; e.rests = t >= 20; if (k >= 5850 && k % 90 == 0) e.note(60 + k / 90 % 5, 0.8); e.process(nullptr, nullptr, l.data(), r.data(), 256); double pk = 0; for (float x : l) pk = std::max(pk, (double)std::fabs(x)); if (t < 20) { own = std::max(own, pk); a += e.ev.nNotes; } else if (t > 21 && k < 5800) { b += e.ev.nNotes; if (t > 28) rest = std::max(rest, pk); } else if (k >= 5850) { keys = std::max(keys, pk); c += e.ev.nNotes; } e.drain(); }
    snprintf(s, 200, "an instrument: %d notes by itself (peak %.2f), %d while it rests (%.4f), %d from the keyboard (%.2f)", a, own, b, rest, c, keys); check(a > 10 && own > 0.02 && b == 0 && rest < 0.02 && c == 8 && keys > 0.02, s); }
  // The host plays, jumps and changes tempo. Every step has to fall on its sixteenth (late ones by the swing).
  { Engine e(48000, 9); e.p[Swing] = 0.5; e.setPlaying(true); double q = 3.37, tempo = 100, worst = 0; int64_t n = 0; std::vector<float> l(256), r(256); int last = e.stepNow(), steps = 0, wrong = 0;
    for (int k = 0; k < 12000; k++) { if (k == 4000) q = 17.8; if (k == 7000) tempo = 133; if (k == 9000) q = 0; e.p[Tempo] = tempo; const double per = tempo / 60 / 48000; e.follow(q); e.process(nullptr, nullptr, l.data(), r.data(), 256); const double q1 = q + per * 256;
      if (e.stepNow() != last) { if (e.stepNow() != last + 1 && !(k >= 3999 && k <= 4002) && !(k >= 8999 && k <= 9002) && k > 2) wrong++; last = e.stepNow(); steps++; const double x = q1 * 4, late = last & 1 ? 0.08 : 0, off = x - (std::floor(x - late) + late); if (k > 3 && std::abs(k - 4000) > 2 && std::abs(k - 9000) > 2) worst = std::max(worst, off / 4 / per); if (((int64_t)std::floor(x - late) - last) % 32 && k > 3) wrong++; }
      q = q1; n += 256; e.drain(); }
    snprintf(s, 200, "follows the host: %d steps, latest %.0f samples into its block, %d out of place", steps, worst, wrong); check(wrong == 0 && worst < 400 && steps > 300, s); }
  // The slowest single block of 128 while eight plants take cuttings all the time.
  { std::vector<double> t; Engine e(48000, 3); e.mode = 2; e.autoSeed = false; e.setPlaying(true); float l[128], r[128]; for (int k = 0; k < 40000; k++) { if (k == 2000) for (int i = 0; i < 8; i++) if (Plant* p = e.addPlant(0.05 + i * 0.05, i / 9.0, i % 7, true)) { p->renew = 1; p->prob = 1; } for (int i = 0; i < 128; i++) l[i] = r[i] = (float)tone(k * 128 + i, 48000); const auto a = std::chrono::steady_clock::now(); e.process(l, r, l, r, 128); t.push_back(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - a).count()); e.drain(); }
    std::sort(t.begin(), t.end()); snprintf(s, 200, "time for 128 samples (2.67 ms of sound): typical %.3f ms, slowest in 1000 %.3f ms", t[t.size() / 2], t[t.size() - t.size() / 1000]); check(t[t.size() - t.size() / 1000] < 1.3, s); }
  printf(bad ? "%d problems\n" : "All good.\n", bad); return bad ? 1 : 0;
}
