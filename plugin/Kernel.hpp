// Between the host's audio thread and everything else. The audio thread never waits: values are atomic,
// commands come through a ring, and what the picture needs is handed over only when the lock happens to be free.
#pragma once
#include "../engine/Garden.h"
#include <atomic>
#include <cstring>
#include <memory>
#include <os/lock.h>

enum : int { SeedParam = garden::ParamCount, AutoParam, AlongParam, KernelParamCount };

struct PlantState { int id, type, len16; double u, v, size, level, prob, renew, pan, grow; bool held, mute, wait; uint8_t pat[16]; int semi; };
struct Command { enum Kind { Add, Restore, Remove, Clear, Capture, Shuffle, Set, Touch, Note } kind; PlantState p{}; int a = 0; double x = 0, y = 0; bool on = false; };

struct Kernel {
  std::unique_ptr<garden::Engine> engine; std::atomic<float> value[KernelParamCount]; float seedNow = -1;
  Command ring[256]; std::atomic<unsigned> head{ 0 }, tail{ 0 };
  os_unfair_lock lock = OS_UNFAIR_LOCK_INIT; PlantState plants[garden::MAX_PLANTS]{}; int nPlants = 0; float level = 0;   // behind the lock
  std::atomic<bool> bypass{ false };

  Kernel() { for (int i = 0; i < garden::ParamCount; i++) value[i] = (float)garden::PARAMS[i].def; value[garden::VoiceKind] = 4; value[SeedParam] = 338; value[AutoParam] = 1; value[AlongParam] = 0; }
  void prepare(double rate) {
    auto e = std::make_unique<garden::Engine>(rate, (int)value[SeedParam].load()); e->mode = 2; seedNow = value[SeedParam]; for (int i = 0; i < garden::ParamCount; i++) e->p[i] = value[i];
    e->setPlaying(true); for (int i = 0; i < nPlants; i++) plant(*e, plants[i]); engine = std::move(e);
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
      case Command::Set: if (q) { q->u = c.p.u; q->v = c.p.v; q->size = c.p.size; q->level = c.p.level; q->prob = c.p.prob; q->renew = c.p.renew; q->pan = c.p.pan; q->mute = c.p.mute; e.changed(*q); } break;
      case Command::Touch: e.touch(c.a, c.on, c.x, c.y); break;
      case Command::Note: e.note(c.x, c.y); break;
    }
  }
  // tempo 0: the host has none. beat < 0: the host stands still, and the garden keeps its own time.
  void process(const float* il, const float* ir, float* ol, float* orr, int n, double tempo, double beat) {
    garden::Engine& e = *engine; for (int i = 0; i < garden::ParamCount; i++) e.p[i] = value[i].load(std::memory_order_relaxed); if (tempo > 0) e.p[garden::Tempo] = tempo < 20 ? 20 : tempo > 400 ? 400 : tempo;
    e.autoSeed = value[AutoParam] > 0.5f; e.along = value[AlongParam] > 0.5f; const float s = value[SeedParam]; if (s != seedNow) { seedNow = s; e.reseed((int)s ? (int)s : 427); }
    for (unsigned t = tail.load(std::memory_order_relaxed); t != head.load(std::memory_order_acquire); t++) { apply(ring[t & 255]); tail.store(t + 1, std::memory_order_release); }
    if (beat >= 0) e.follow(beat); e.process(il, ir, ol, orr, n);
    if (os_unfair_lock_trylock(&lock)) {
      level = level > e.ev.level ? level : e.ev.level; nPlants = e.nPlants;
      for (int i = 0; i < e.nPlants; i++) { const garden::Plant& q = e.plants[i]; PlantState& o = plants[i]; o = { q.id, q.type, q.len16, q.u, q.v, q.size, q.level, q.prob, q.renew, q.pan, q.grow, q.held, q.mute, q.wait || !q.len, {}, e.semitones(q) }; std::memcpy(o.pat, q.pat, 16); }
      os_unfair_lock_unlock(&lock); e.drain();
    }
  }
};
