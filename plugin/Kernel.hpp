// Between the host's audio thread and everything else. The audio thread never waits: values are atomic,
// commands come through a ring, and what the picture needs is handed over only when the lock happens to be free.
#pragma once
#include "../engine/Garden.h"
#include <atomic>
#include <cstring>
#include <memory>
#include <os/lock.h>

enum : int { SeedParam = garden::ParamCount, AutoParam, AlongParam, SyncParam, TreeParamCount, MixedParam = TreeParamCount, KindsParam, OwnParam, KernelParamCount };   // a bit for every instrument that plays in Mixed, every plant that may grow, and every semitone in your own scale (0: not made yet)

struct PlantState { int id, type, len16; double u, v, size, level, prob, renew, pan, grow; bool held, mute, wait; uint8_t pat[16]; int semi, head; float wave[24]; };
enum Field : unsigned { HasU = 1, HasV = 2, HasType = 4, HasSize = 8, HasLevel = 16, HasProb = 32, HasRenew = 64, HasPan = 128, HasMute = 256, HasLen = 512, HasPat = 1024 };
struct Command { enum Kind { Add, Restore, Remove, Clear, Capture, Shuffle, Free, Set, Touch, Note, Degree } kind; PlantState p{}; unsigned has = 0; int a = 0; double x = 0, y = 0; bool on = false; };
// What has sounded since the screen last asked. If nobody asks, it fills up and stays that way.
struct Picture { float env[1024], hit[256], level = 0; int note[512], hitId[256], nEnv = 0, nNote = 0, nHit = 0; bool fresh = true; double clk = 1, tempo = 0, rate = 48000; };

struct Kernel {
  std::unique_ptr<garden::Engine> engine; std::atomic<float> value[KernelParamCount]; float seedNow = -1;
  Command ring[256]; std::atomic<unsigned> head{ 0 }, tail{ 0 };
  os_unfair_lock lock = OS_UNFAIR_LOCK_INIT; PlantState plants[garden::MAX_PLANTS]{}; int nPlants = 0; Picture picture;   // behind the lock
  std::atomic<unsigned> blocks{ 0 }; float mixedNow = -1, kindsNow = -1, ownNow = -1;
  std::atomic<bool> bypass{ false };
  const bool instrument;                          // no sound comes in, and the ensemble plays by itself unless it is told to rest

  explicit Kernel(bool i) : instrument(i) {
    double v[garden::ParamCount]; for (int k = 0; k < garden::ParamCount; k++) v[k] = garden::PARAMS[k].def; garden::seedling(338, v);      // the climate of the first seed, as in the web version
    for (int k = 0; k < garden::ParamCount; k++) value[k] = (float)v[k]; value[garden::VoiceKind] = 4; value[SeedParam] = 338; value[SyncParam] = i ? 0 : 1; value[AutoParam] = 1; value[AlongParam] = i ? 1 : 0; value[MixedParam] = 15; value[KindsParam] = 127; value[OwnParam] = 0;
  }
  void prepare(double rate) {
    auto e = std::make_unique<garden::Engine>(rate, (int)value[SeedParam].load()); e->mode = instrument ? 0 : 2; seedNow = value[SeedParam]; for (int i = 0; i < garden::ParamCount; i++) e->p[i] = value[i];
    e->setPlaying(true); mixedNow = kindsNow = ownNow = -1; for (int i = 0; i < nPlants; i++) plant(*e, plants[i]); engine = std::move(e);
  }
  bool send(const Command& c) { const unsigned h = head.load(std::memory_order_relaxed); if (h - tail.load(std::memory_order_acquire) >= 256) return false; ring[h & 255] = c; head.store(h + 1, std::memory_order_release); return true; }

  static void plant(garden::Engine& e, const PlantState& s) {
    garden::Plant* q = e.addPlant(s.u, s.v, s.type, s.held); if (!q) return; q->size = s.size; q->level = s.level; q->prob = s.prob; q->renew = s.renew; q->pan = s.pan; q->grow = s.grow; q->mute = s.mute; if (s.len16 >= 1 && s.len16 <= 16) { q->len16 = s.len16; std::memcpy(q->pat, s.pat, 16); }
  }
  void apply(const Command& c) {
    garden::Engine& e = *engine; garden::Plant* q = c.p.id ? e.find(c.p.id) : nullptr;
    switch (c.kind) {
      case Command::Add: e.addPlant(c.x, c.y, c.a, true); break;
      case Command::Restore: plant(e, c.p); break;
      case Command::Remove: e.removePlant(c.p.id); break;
      case Command::Clear: e.clearPlants(); break;
      case Command::Capture: if (q) { e.changed(*q); e.capture(*q); } break;
      case Command::Shuffle: if (q) { e.changed(*q); e.pattern(*q); } break;
      case Command::Free: if (q) { q->held = false; e.ev.dirty = true; } break;
      case Command::Set: if (q) {
        const unsigned h = c.has; if (h & HasU) q->u = c.p.u; if (h & HasV) q->v = c.p.v; if (h & HasType) q->type = c.p.type; if (h & HasSize) q->size = c.p.size; if (h & HasLevel) q->level = c.p.level; if (h & HasProb) q->prob = c.p.prob;
        if (h & HasRenew) q->renew = c.p.renew; if (h & HasPan) q->pan = c.p.pan; if (h & HasMute) q->mute = c.p.mute; if (h & HasLen) q->len16 = c.p.len16; if (h & HasPat) std::memcpy(q->pat, c.p.pat, 16); e.changed(*q);
      } break;
      case Command::Touch: e.touch(c.a, c.on, c.x, c.y); break;
      case Command::Note: e.note(c.x, c.y); break;
      case Command::Degree: e.note(e.degToMidi(c.x), c.y); break;
    }
  }
  // tempo 0: the host has none. beat < 0: the host stands still, and the garden keeps its own time.
  void process(const float* il, const float* ir, float* ol, float* orr, int n, double tempo, double beat) {
    if (value[SyncParam] < 0.5f) { tempo = 0; beat = -1; }                              // the instrument keeps the tempo of its seed, unless it is asked to follow
    garden::Engine& e = *engine; for (int i = 0; i < garden::ParamCount; i++) e.p[i] = value[i].load(std::memory_order_relaxed); if (tempo > 0) e.p[garden::Tempo] = tempo < 20 ? 20 : tempo > 400 ? 400 : tempo;
    e.autoSeed = value[AutoParam] > 0.5f; e.along = value[AlongParam] > 0.5f; e.rests = !e.along; const float m = value[MixedParam]; if (m != mixedNow) { mixedNow = m; int k[13], c = 0; for (int i = 0; i < 13; i++) if ((int)m >> i & 1) k[c++] = i; e.players(k, c); }
    if (value[KindsParam] != kindsNow) { kindsNow = value[KindsParam]; e.allow((int)kindsNow); } if (value[OwnParam] != ownNow) { ownNow = value[OwnParam]; e.ownScale(ownNow > 0 ? (int)ownNow : 0x4A9); }       // 0x4A9: minor pentatonic
    const float s = value[SeedParam]; if (s != seedNow) { seedNow = s; e.reseed((int)s ? (int)s : 427); }
    for (unsigned t = tail.load(std::memory_order_relaxed); t != head.load(std::memory_order_acquire); t++) { apply(ring[t & 255]); tail.store(t + 1, std::memory_order_release); }
    if (beat >= 0) e.follow(beat); e.process(il, ir, ol, orr, n);
    if (os_unfair_lock_trylock(&lock)) {
      Picture& o = picture; const garden::Events& v = e.ev; if (v.level > o.level) o.level = v.level; o.fresh |= v.dirty; o.clk = e.clock(); o.tempo = tempo; o.rate = e.sampleRate(); nPlants = e.nPlants;
      for (int i = 0; i < v.nEnv && o.nEnv < 512; i++, o.nEnv++) { o.env[o.nEnv * 2] = v.env[i].level; o.env[o.nEnv * 2 + 1] = v.env[i].bright; }
      for (int i = 0; i < v.nNotes && o.nNote < 256; i++, o.nNote++) { o.note[o.nNote * 2] = v.notes[i].midi; o.note[o.nNote * 2 + 1] = v.notes[i].kind; } for (int i = 0; i < v.nHits && o.nHit < 256; i++, o.nHit++) { o.hitId[o.nHit] = v.hits[i].id; o.hit[o.nHit] = v.hits[i].strength; }
      for (int i = 0; i < e.nPlants; i++) { const garden::Plant& q = e.plants[i]; PlantState& o = plants[i]; o = { q.id, q.type, q.len16, q.u, q.v, q.size, q.level, q.prob, q.renew, q.pan, q.grow, q.held, q.mute, q.wait || !q.len, {}, e.semitones(q), q.len16 > 0 ? (q.at + q.len16 - 1) % q.len16 : 0, {} }; std::memcpy(o.pat, q.pat, 16); std::memcpy(o.wave, q.wave, sizeof o.wave); }
      os_unfair_lock_unlock(&lock); e.drain();
    }
    blocks.fetch_add(1, std::memory_order_relaxed);
  }
};
