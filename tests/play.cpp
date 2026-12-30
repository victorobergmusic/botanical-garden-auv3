// Plays a script through the engine and writes 32-bit float stereo. Used by compare.js.
//   play <seed> <blocks> <script> <input.f32 or -> <out.f32>
#include "../engine/Garden.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <new>
#include <sstream>
#include <string>
#include <cstring>
static bool counting = false; static long allocations = 0;
void* operator new(size_t n) { if (counting) allocations++; if (void* p = std::malloc(n)) return p; throw std::bad_alloc(); }
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }
using namespace garden;
struct Cmd { int at; std::string k; std::vector<std::string> a; };
int main(int argc, char** argv) {
  if (argc < 6) return 1; const int seed = atoi(argv[1]), blocks = atoi(argv[2]); std::vector<Cmd> cmds; std::ifstream f(argv[3]); std::string line;
  while (std::getline(f, line)) { std::istringstream s(line); Cmd c; if (!(s >> c.at >> c.k)) continue; std::string x; while (s >> x) c.a.push_back(x); cmds.push_back(c); }
  std::vector<float> in; const bool live = strcmp(argv[4], "-") != 0; if (live) { std::ifstream g(argv[4], std::ios::binary | std::ios::ate); in.resize(g.tellg() / 4); g.seekg(0); g.read((char*)in.data(), in.size() * 4); }
  Engine e(48000, 427); seedling(seed, e.p); e.reseed(seed); std::vector<float> out((size_t)blocks * 256); float il[128], ir[128], l[128], r[128]; size_t c = 0; long notes = 0, hits = 0; double busy = 0, worst = 0;
  for (int b = 0; b < blocks; b++) {
    for (; c < cmds.size() && cmds[c].at <= b; c++) {
      const Cmd& q = cmds[c]; auto n = [&](size_t i) { return i < q.a.size() ? atof(q.a[i].c_str()) : 0; };
      if (q.k == "param") { for (int i = 0; i < ParamCount; i++) if (q.a[0] == PARAMS[i].name) e.p[i] = n(1); }
      else if (q.k == "play") e.setPlaying(n(0)); else if (q.k == "auto") e.autoSeed = n(0); else if (q.k == "live") e.mode = 2; else if (q.k == "along") e.along = n(0);
      else if (q.k == "add") e.addPlant(n(0), n(1), (int)n(2), true); else if (q.k == "clear") e.clearPlants(); else if (q.k == "note") e.note(n(0), n(1)); else if (q.k == "touch") e.touch((int)n(0), n(1), n(2), n(3));
      else if (q.k == "players") { int k[16], m = 0; for (auto& x : q.a) k[m++] = atoi(x.c_str()); e.players(k, m); }
      else if (e.nPlants) { Plant& p = e.plants[(int)n(0) % e.nPlants]; if (q.k == "remove") e.removePlant(p.id); else if (q.k == "capture") { p.held = true; e.capture(p); } else if (q.k == "shuffle") { p.held = true; e.pattern(p); } else if (q.k == "set") { p.v = n(1); p.size = n(2); p.level = n(3); e.changed(p); } }
    }
    if (live) for (int i = 0; i < 128; i++) { const size_t k = ((size_t)b * 128 + i) * 2; il[i] = k + 1 < in.size() ? in[k] : 0; ir[i] = k + 1 < in.size() ? in[k + 1] : 0; }
    const auto t = std::chrono::steady_clock::now(); counting = true; e.process(live ? il : nullptr, live ? ir : nullptr, l, r, 128); counting = false; const double d = std::chrono::duration<double>(std::chrono::steady_clock::now() - t).count(); busy += d; if (d > worst) worst = d;
    notes += e.ev.nNotes; hits += e.ev.nHits; if (b % 12 == 0) e.drain(); else e.ev.nNotes = e.ev.nHits = 0;
    for (int i = 0; i < 128; i++) { out[(size_t)b * 256 + i * 2] = l[i]; out[(size_t)b * 256 + i * 2 + 1] = r[i]; }
  }
  std::ofstream o(argv[5], std::ios::binary); o.write((char*)out.data(), out.size() * 4);
  printf("%ld %ld %ld %.2f %.0f\n", notes, hits, allocations, busy / (blocks * 128 / 48000.0) * 100, worst / (128 / 48000.0) * 100); return allocations ? 2 : 0;
}
