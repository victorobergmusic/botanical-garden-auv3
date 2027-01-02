// Botanical Garden: the sound engine, in C++.
//
// A port of reference/engine.js, the engine of the web version, with the same arithmetic and the
// same order of random numbers, so that both can be compared sample by sample (see tests/).
// What differs: sound comes in live instead of from a file, and nothing is allocated, locked or
// freed after the constructor, so process() is safe on an audio thread.
#pragma once
#include <cstdint>
#include <vector>

namespace garden {

constexpr int MAX_PLANTS = 8, BLOCK = 128, RIVER_SECONDS = 8;
enum Param { Tempo, Root, Scale, VoiceKind, Rain, Register, Light, Nature, Wander, Direct, Cutting, Growth, Wind, Stream, Cycle, Sway, Mist, Echo, Autumn, Volume, Swing, Mix, MistLast, InputGain, ParamCount };
struct ParamInfo { const char* name; const char* label; double min, max, def; };
extern const ParamInfo PARAMS[ParamCount];

struct Rng {
  uint32_t s = 0;
  void seed(double n);
  double operator()();
};
void seedling(int seed, double* params);          // the climate that belongs to a seed

struct Voice {                                    // piano, string, kalimba, flute
  bool on = false; int kind = 0; int64_t t = 0; double sr = 48000, vel = 0, pan = 0.5, lp = 0, lp2 = 0, nz = 0, life = 0;
  std::vector<float> ks; double re[7]{}, im[7]{}, cr[7]{}, ci[7]{}, amp[7]{};
  int kl = 0, kp = 0; double kf = 0, kd = 0, p1 = 0, p2 = 0, p3 = 0, w1 = 0, w2 = 0, w3 = 0, e1 = 0, e2 = 0, d1 = 0, d2 = 0, ix = 0, dur = 0, env = 0, tone = 0;
  void start(int kind, double freq, double vel, double tone, Rng& r);
  void render(float* out, float* dl, float* dr, int n, Rng& r);
};
struct Extra {                                    // sine, analog, pad, bowl, claves, tingsha, log drum, rattle
  bool on = false; int kind = 0, n = 0; int64_t t = 0; double sr = 48000, f = 0, hard = 0, vel = 0, pan = 0.5, env = 0, nz = 0, nd = 0, nc = 0, lp = 0, a = 0, b = 0, p1 = 0, p2 = 0, p3 = 0;
  double re[6]{}, im[6]{}, cr[6]{}, ci[6]{}, z[4]{}, i1 = 0, i2 = 0, i3 = 0, fc = 0, k = 0, g = 0, dur = 0, life = 0, att = 0, tau = 0, c1 = 0, c2 = 0, gap = 0;
  void ring(int k, double f, double amp, double tau);
  void start(int kind, double f, double vel, double light, Rng& r);
  void render(float* out, float* dl, float* dr, int n, Rng& r);
};

struct Partial { double f, a; };
struct Plant {
  int id = 0, type = 0, slot = 0, side = 0, len = 0, len16 = 16, at = 0, bloom = 0, parts = 0; double u = 0, v = 0;
  bool held = false, mute = false, wait = false; double size = 0.5, level = 0.7, prob = 0.85, renew = 0.12, pan = 0.5;
  double norm = 1, off = 0, grow = 0, lfo = 0, lw = 0, cloud = 0, cloudStart = 0, cloudNext = 0, cloudPos = 0; int64_t due = 0, dueAt = 0;
  uint8_t pat[16]{}; Partial sp[12]; float wave[24]{};
};

// What the picture needs to know. Filled while the sound runs, emptied by drain().
struct Events {
  struct Env { float level, bright; }; struct Note { int midi, kind; }; struct Hit { int id; float strength; };
  Env env[512]; Note notes[256]; Hit hits[512]; int nEnv = 0, nNotes = 0, nHits = 0; bool dirty = true; float level = 0;
};

class Engine {
public:
  Engine(double sampleRate, int seed);
  double p[ParamCount];
  bool playing = false, autoSeed = true, along = false;      // along: the ensemble plays together with the live sound
  bool rests = false;                                        // without live sound: the ensemble is quiet, and only notes sent here sound
  int kinds = 127;                                           // a bit for every plant that may grow by itself, or where a finger taps
  void allow(int bits);                                      // none counts as all. Wild plants that no longer may grow here leave
  void ownScale(int bits);                                   // scale 5: a bit for every semitone above the key, which itself is always in
  int mode = 0;                                              // 0: the ensemble. 2: live sound from the host

  // in may be null. in and out may be the same buffers.
  void process(const float* inL, const float* inR, float* outL, float* outR, int n);

  void reseed(int seed);
  void setPlaying(bool on);
  void note(double midi, double vel, int kind = -1);
  void players(const int* kinds, int n);                     // which instruments play in Mixed
  void touch(int id, bool on, double u = 0, double v = 0);
  Plant* addPlant(double u, double v, int type, bool held);  // type -1: any
  void removePlant(int id);
  void clearPlants();
  Plant* find(int id);
  void capture(Plant& e);
  void pattern(Plant& e);
  bool ensemble() const { return mode == 2 ? along : !rests; }
  double degToMidi(double deg) const;
  void changed(Plant& e) { e.held = true; ev.dirty = true; }
  int semitones(const Plant& e) const;
  void follow(double quarterNotes);                          // lock the steps to the host's position

  Plant plants[MAX_PLANTS]; int nPlants = 0;
  Events ev; void drain() { ev.nEnv = ev.nNotes = ev.nHits = 0; ev.dirty = false; ev.level = 0; }
  double arc() const { return arcPos; } double clock() const { return clk; } int stepNow() const { return step; } int64_t position() const { return pos; }
  double sampleRate() const { return sr; }
  double dryGain = 1;

private:
  struct Ping { double x = 0, a = 0, b = 0, c1 = 0, c2 = 0, pan = 0.5; };
  struct Fauna { bool on = false; int kind = 0, rep = 0; int64_t t = 0; double ph = 0, z = 0, z2 = 0, pan = 0, amp = 0, f = 0, n = 0, up = 0, c = 0, g = 0, d = 0, tr = 0, gap = 0; };
  struct Sine { bool on = false; double ph = 0, w = 0, n = 0, a = 0, l = 0, r = 0; int64_t d = 0, t = 0; };
  struct Grain { bool on = false, ring = false; const float* b = nullptr; int n = 0, slot = -1, len = 0, i = 0, env = 0; double pos = 0, rate = 0, g0 = 0, amp = 0, pl = 0, pr = 0, hp = 0, z = 0; };
  struct Queued { double t; const float* b; int n; bool ring; double pos, rate, dur, amp, pan; int env, id; double hp, glide; int slot; };
  struct Touch { bool on = false; int id = 0; double next = 0, u = 0, v = 0; };
  struct MotifNote { int s, d; double v, w; };
  struct Room { std::vector<float> b; int i = 0; double lp = 0; };

  double stepLen() const { return 60 / p[Tempo] / 4 * sr; }
  double snipLen(const Plant& e) const;
  double breath(const Plant& e) const;
  float* buffer(const Plant& e) { return &cuttings[(size_t)(e.slot * 2 + e.side) * snip]; }
  int freeSlot() const;
  double env(int64_t b) const { return envs[(size_t)(((b % elen) + elen) % elen)]; }
  void push(const Queued& q) { if (nQueue < (int)queue.size()) queue[nQueue++] = q; }
  void hit(int id, double s) { if (ev.nHits < 512) ev.hits[ev.nHits++] = { id, (float)s }; }
  void heard(double midi, int kind) { if (ev.nNotes < 256) ev.notes[ev.nNotes++] = { (int)midi, kind }; }
  void ping(); void wild(int kind, double amp); void renderWild(int n); void leaf();
  void tick(); void onBar(); double pickV(); int pickType(); int pickLand(); void live(Plant& e); void grab(Plant& e, int64_t at); int spectrum(const float* b, int n, Partial* out);
  void stepPlant(Plant& e); void fire(const Queued& q);
  void block(const float* inL, const float* inR, float* L, float* R, int n);
  void fx(float* L, float* R, int n);
  double tap(const std::vector<float>& b, double dly) const;

  double sr; Rng rnd; int64_t pos = 0, rw = 0; int rlen, elen, eb = 256, snip;
  std::vector<float> stream, envs, cuttings; double eacc = 0; int ecnt = 0;
  std::vector<Voice> voices; std::vector<Extra> extras; Ping pings[10]; Fauna fauna[12]; Sine sines[48]; Grain grains[56]; std::vector<Queued> queue; int nQueue = 0; Touch touches[12]; int nTouches = 0;
  int high[32], low[32], nHigh = 0, nLow = 0;
  struct { int left = 0, deg = 0, dir = 1, gap = 2; } walk;
  int own[12]{ 0, 3, 5, 7, 10 }, nOwn = 5; MotifNote motif[8]; int nMotif = 0; const int* prog; const int* prog2; int nextId = 1;
  float back[BLOCK], fl[BLOCK], fr[BLOCK], src[BLOCK], dl[BLOCK], dr[BLOCK], gl[BLOCK], gr[BLOCK];
  double sm[ParamCount];
  double clk = 1, clkPhase = 0, dip = 1, dipUntil = 0; struct { double l = 0, r = 0, pl = 0, pr = 0, fl = 0, fr = 0, gl = 0, gr = 0; } dec;
  int dlen, dw = 0; std::vector<float> del[2]; double dph = 0, dcur[2]{}, dprev[2]{}, dlp[2]{}, dticks = 0;
  Room fdn[8]; double fo[8]{}, fg[8]{}, rtk = -1; std::vector<float> pre; int prei = 0;
  int wlen; std::vector<float> wow[2]; int64_t wi = 0; double wp1 = 0, wp2 = 0, wr = 0, wrt = 0;
  int sklen; std::vector<float> sk[2]; int64_t ski = 0; struct { bool on = false; int64_t a = 0; int len = 0, i = 0, rep = 0; } skip;
  double drop = 1, dropT = 1, dropN = 0, hx[2]{}, hy[2]{}, sl = 0, sh = 0, hiss = 0, lev = 0, gate = 0, wet = 1, dry = 0;
  double colAcc = 0; int colZ = 0, colN = 0;
  int step = -1, bar = 0; double nextStep = 0, arcLen = 75, arcPos = 0;
  int64_t leafAt = 0; double nextLeaf = 0; std::vector<float> ltmp; std::vector<double> fre, fim, tw, hann;
};

} // namespace garden
