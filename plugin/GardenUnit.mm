#import "GardenUnit.h"
#import <CoreAudioKit/CoreAudioKit.h>
#import "Kernel.hpp"
#import <QuartzCore/QuartzCore.h>
#include <cmath>
#include <string>
#include <vector>

using namespace garden;
static NSString *const GardenKey = @"botanical-garden";

@implementation GardenUnit {
  std::unique_ptr<Kernel> _kernel;
  AUAudioUnitBus *_in, *_out;
  AUAudioUnitBusArray *_ins, *_outs;
  AUParameterTree *_tree;
  std::vector<float> _buffers;
  AUHostMusicalContextBlock _music;
  AUHostTransportStateBlock _transport;
  unsigned _blocks; double _heard;
}

- (instancetype)initWithComponentDescription:(AudioComponentDescription)d options:(AudioComponentInstantiationOptions)o error:(NSError **)err {
  if (!(self = [super initWithComponentDescription:d options:o error:err])) return nil;
  _instrument = d.componentType == kAudioUnitType_MusicDevice; _kernel = std::make_unique<Kernel>(_instrument);
  AVAudioFormat *f = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:2];
  _in = [[AUAudioUnitBus alloc] initWithFormat:f error:err]; _out = [[AUAudioUnitBus alloc] initWithFormat:f error:err]; if (!_in || !_out) return nil;
  _ins = [[AUAudioUnitBusArray alloc] initWithAudioUnit:self busType:AUAudioUnitBusTypeInput busses:_instrument ? @[] : @[_in]];
  _outs = [[AUAudioUnitBusArray alloc] initWithAudioUnit:self busType:AUAudioUnitBusTypeOutput busses:@[_out]];
  self.maximumFramesToRender = 4096; [self buildParameters]; return self;
}

- (void)buildParameters {
  NSArray *keys = @[@"C", @"C#", @"D", @"D#", @"E", @"F", @"F#", @"G", @"G#", @"A", @"A#", @"B"], *scales = @[@"Minor pentatonic", @"Major pentatonic", @"Dorian", @"Lydian", @"Open", @"Your own"];
  NSArray *voices = @[@"Piano", @"String", @"Kalimba", @"Flute", @"Mixed", @"Sine", @"Analog", @"Pad", @"Bowl", @"Claves", @"Tingsha", @"Log drum", @"Rattle"];
  const AudioUnitParameterOptions rw = kAudioUnitParameterFlag_IsReadable | kAudioUnitParameterFlag_IsWritable; NSMutableArray *all = [NSMutableArray array];
  auto add = [&](NSString *k, NSString *n, AUParameterAddress a, double lo, double hi, AudioUnitParameterUnit u, NSArray *names, double def) { AUParameter *p = [AUParameterTree createParameterWithIdentifier:k name:n address:a min:lo max:hi unit:u unitName:nil flags:rw valueStrings:names dependentParameters:nil]; p.value = def; [all addObject:p]; };
  for (int i = 0; i < ParamCount; i++) {
    if (_instrument && (i == Mix || i == InputGain)) continue;                                          // there is nothing dry to mix with
    const ParamInfo &q = PARAMS[i]; NSArray *names = i == Root ? keys : i == Scale ? scales : i == VoiceKind ? voices : nil;
    add(@(q.name), @(q.label), i, q.min, q.max, names ? kAudioUnitParameterUnit_Indexed : i == MistLast ? kAudioUnitParameterUnit_Boolean : i == Tempo ? kAudioUnitParameterUnit_BPM : kAudioUnitParameterUnit_Generic, names, _kernel->value[i]);
  }
  add(@"seed", @"Seed", SeedParam, 0, 9999, kAudioUnitParameterUnit_Generic, nil, 338); add(@"auto", @"Self-seeding", AutoParam, 0, 1, kAudioUnitParameterUnit_Boolean, nil, 1); add(@"along", _instrument ? @"Ensemble" : @"Ensemble joins", AlongParam, 0, 1, kAudioUnitParameterUnit_Boolean, nil, _instrument ? 1 : 0);
  if (_instrument) add(@"sync", @"Host tempo", SyncParam, 0, 1, kAudioUnitParameterUnit_Boolean, nil, 0);
  _tree = [AUParameterTree createTreeWithChildren:all]; Kernel *k = _kernel.get();
  _tree.implementorValueObserver = ^(AUParameter *p, AUValue v) { if (p.address < TreeParamCount) k->value[p.address] = v; };
  _tree.implementorValueProvider = ^AUValue(AUParameter *p) { return p.address < TreeParamCount ? k->value[p.address].load() : 0; };
}
- (AUParameterTree *)parameterTree { return _tree; }
- (void)setParameterTree:(AUParameterTree *)t {}
- (AUAudioUnitBusArray *)inputBusses { return _ins; }
- (AUAudioUnitBusArray *)outputBusses { return _outs; }
- (NSArray<NSNumber *> *)channelCapabilities { return _instrument ? @[@0, @2] : @[@2, @2]; }
- (BOOL)supportsUserPresets { return YES; }
- (NSIndexSet *)supportedViewConfigurations:(NSArray<AUAudioUnitViewConfiguration *> *)a { return [NSIndexSet indexSetWithIndexesInRange:NSMakeRange(0, a.count)]; }
- (NSTimeInterval)tailTime { return 8; }
- (void)setShouldBypassEffect:(BOOL)b { _kernel->bypass = b; }
- (BOOL)shouldBypassEffect { return _kernel->bypass; }

- (BOOL)allocateRenderResourcesAndReturnError:(NSError **)err {
  if ((!_instrument && (_in.format.sampleRate != _out.format.sampleRate || _in.format.channelCount != 2)) || _out.format.channelCount != 2) { if (err) *err = [NSError errorWithDomain:NSOSStatusErrorDomain code:kAudioUnitErr_FormatNotSupported userInfo:nil]; return NO; }
  if (![super allocateRenderResourcesAndReturnError:err]) return NO;
  _buffers.assign((size_t)self.maximumFramesToRender * 4, 0); _music = self.musicalContextBlock; _transport = self.transportStateBlock; _kernel->prepare(_out.format.sampleRate); return YES;
}
- (void)deallocateRenderResources { [super deallocateRenderResources]; _music = nil; _transport = nil; }

- (AUInternalRenderBlock)internalRenderBlock {
  Kernel *k = _kernel.get(); std::vector<float> *buf = &_buffers; AUHostMusicalContextBlock __strong *music = &_music; AUHostTransportStateBlock __strong *transport = &_transport;
  return ^AUAudioUnitStatus(AudioUnitRenderActionFlags *flags, const AudioTimeStamp *ts, AUAudioFrameCount n, NSInteger bus, AudioBufferList *out, const AURenderEvent *events, AURenderPullInputBlock pull) {
    const size_t max = buf->size() / 4; if (!k->engine || n > max) return kAudioUnitErr_TooManyFramesToProcess; if (!pull && !k->instrument) return kAudioUnitErr_NoConnection;
#if defined(__aarch64__)
    uint64_t fp; __asm__ volatile("mrs %0, fpcr" : "=r"(fp)); __asm__ volatile("msr fpcr, %0" : : "r"(fp | (1ull << 24)));     // vanishing numbers count as zero
#endif
    float *b = buf->data(); struct { AudioBufferList l; AudioBuffer second; } in; in.l.mNumberBuffers = 2;
    for (int c = 0; c < 2; c++) in.l.mBuffers[c] = { 1, (UInt32)(n * sizeof(float)), b + c * max };
    AudioUnitRenderActionFlags pf = 0; AUAudioUnitStatus st = k->instrument ? noErr : pull(&pf, ts, n, 0, &in.l);
    if (st == noErr) {
      float *o[2]; for (int c = 0; c < 2; c++) { AudioBuffer &q = out->mBuffers[c < (int)out->mNumberBuffers ? c : 0]; if (!q.mData) q.mData = b + (2 + c) * max; q.mDataByteSize = (UInt32)(n * sizeof(float)); o[c] = (float *)q.mData; }
      double tempo = 0, beat = 0; bool moving = false; AUHostTransportStateFlags tf = 0; if (*transport && (*transport)(&tf, nil, nil, nil)) moving = (tf & AUHostTransportStateMoving) != 0; const bool has = *music && (*music)(&tempo, nil, nil, &beat, nil, nil);
      const float *il = k->instrument ? nullptr : (const float *)in.l.mBuffers[0].mData, *ir = k->instrument ? nullptr : (const float *)in.l.mBuffers[1].mData; const bool away = k->bypass; AUAudioFrameCount at = 0; double where = has && moving ? beat : -1;
      auto run = [&](AUAudioFrameCount to) {                                                             // up to the next note, so that it starts where it should
        if (to <= at) return; const AUAudioFrameCount m = to - at; if (!away) k->process(il ? il + at : nullptr, ir ? ir + at : nullptr, o[0] + at, out->mNumberBuffers > 1 ? o[1] + at : nullptr, (int)m, has ? tempo : 0, where);
        else for (int c = 0; c < 2; c++) { const float *from = c ? ir : il; if (from) memmove(o[c] + at, from + at, m * sizeof(float)); else memset(o[c] + at, 0, m * sizeof(float)); } at = to; where = -1;
      };
      for (const AURenderEvent *e = events; e; e = e->head.next) {
        if (e->head.eventType == AURenderEventParameter || e->head.eventType == AURenderEventParameterRamp) { const AUParameterAddress a = e->parameter.parameterAddress; if (a < TreeParamCount) k->value[a] = e->parameter.value; }
        else if (e->head.eventType == AURenderEventMIDI && e->MIDI.length == 3 && (e->MIDI.data[0] & 0xF0) == 0x90 && e->MIDI.data[2]) { const double late = (double)e->head.eventSampleTime - ts->mSampleTime; if (late > 0 && late < n) run((AUAudioFrameCount)late); k->engine->note(e->MIDI.data[1], e->MIDI.data[2] / 127.0); }
      }
      run(n);
    }
#if defined(__aarch64__)
    __asm__ volatile("msr fpcr, %0" : : "r"(fp));
#endif
    return st;
  };
}

/* ----- the plants, for the picture and for saving ----- */
- (NSArray<NSDictionary<NSString *, id> *> *)plants {
  PlantState p[MAX_PLANTS]; os_unfair_lock_lock(&_kernel->lock); const int n = _kernel->nPlants; memcpy(p, _kernel->plants, sizeof p); os_unfair_lock_unlock(&_kernel->lock); NSMutableArray *a = [NSMutableArray array];
  for (int i = 0; i < n; i++) { const PlantState &q = p[i]; NSMutableArray *pat = [NSMutableArray array]; for (int j = 0; j < 16; j++) [pat addObject:@(q.pat[j])];
    [a addObject:@{ @"id": @(q.id), @"type": @(q.type), @"u": @(q.u), @"v": @(q.v), @"size": @(q.size), @"level": @(q.level), @"prob": @(q.prob), @"renew": @(q.renew), @"pan": @(q.pan), @"grow": @(q.grow), @"held": @(q.held), @"mute": @(q.mute), @"wait": @(q.wait), @"len16": @(q.len16), @"pat": pat, @"semi": @(q.semi) }]; }
  return a;
}
- (void)resetPicture { os_unfair_lock_lock(&_kernel->lock); _kernel->picture = Picture{}; os_unfair_lock_unlock(&_kernel->lock); }
- (NSString *)takePicture {
  auto held = std::make_unique<Picture>(); Picture &q = *held; PlantState p[MAX_PLANTS]; Kernel &k = *_kernel;
  os_unfair_lock_lock(&k.lock); q = k.picture; const int n = k.nPlants; memcpy(p, k.plants, sizeof p); Picture &o = k.picture; o.nEnv = o.nNote = o.nHit = 0; o.level = 0; o.fresh = false; os_unfair_lock_unlock(&k.lock);
  const unsigned b = k.blocks; const double now = CACurrentMediaTime(); if (b != _blocks) { _blocks = b; _heard = now; } const bool playing = b && now - _heard < 0.4;
  std::string s; s.reserve(4096); char t[48]; auto num = [&](double x) { snprintf(t, sizeof t, "%.4g", std::isfinite(x) ? x : 0.0); s += t; };
  auto list = [&](const char *name, int c, auto at) { s += '"'; s += name; s += "\":["; for (int i = 0; i < c; i++) { if (i) s += ','; num(at(i)); } s += "],"; }; auto one = [&](const char *name, double x) { s += '"'; s += name; s += "\":"; num(x); s += ','; };
  s += '{'; list("env", q.nEnv * 2, [&](int i) { return (double)q.env[i]; }); list("notes", q.nNote * 2, [&](int i) { return (double)q.note[i]; }); list("hits", q.nHit * 2, [&](int i) { return i & 1 ? (double)q.hit[i / 2] : (double)q.hitId[i / 2]; }); list("heads", n, [&](int i) { return (double)p[i].head; });
  const int m = (int)k.value[MixedParam].load(); int ks[13], c = 0; for (int i = 0; i < 13; i++) if (m >> i & 1) ks[c++] = i; list("mixed", c, [&](int i) { return (double)ks[i]; });
  auto ticks = [&](const char *name, int which, int count) { const int b = (int)k.value[which].load(); int is[12], l = 0; for (int i = 0; i < count; i++) if (b >> i & 1) is[l++] = i; list(name, l, [&](int i) { return (double)is[i]; }); }; ticks("kinds", KindsParam, 7); ticks("own", OwnParam, 12);
  one("level", q.level); one("clk", q.clk); one("tempo", q.tempo); snprintf(t, sizeof t, "\"rate\":%.0f,", q.rate); s += t;
  if (q.fresh) {
    s += "\"plants\":["; auto yes = [&](const char *name, bool x) { s += '"'; s += name; s += x ? "\":true," : "\":false,"; };
    for (int i = 0; i < n; i++) { const PlantState &e = p[i]; if (i) s += ','; s += '{'; snprintf(t, sizeof t, "\"id\":%d,", e.id); s += t; one("u", e.u); one("v", e.v); one("type", e.type); one("size", e.size); one("level", e.level); one("prob", e.prob); one("renew", e.renew); one("pan", e.pan); one("grow", e.grow); one("len16", e.len16); one("semi", e.semi); yes("held", e.held); yes("mute", e.mute); yes("wait", e.wait); list("pat", 16, [&](int j) { return (double)e.pat[j]; }); list("wave", 24, [&](int j) { return (double)e.wave[j]; }); s.back() = '}'; }
    s += "],";
  }
  s += playing ? "\"playing\":true}" : "\"playing\":false}"; return @(s.c_str());
}
- (void)send:(NSDictionary<NSString *, id> *)m {
  NSString *k = m[@"k"]; if (![k isKindOfClass:NSString.class]) return; NSDictionary *vs = [m[@"values"] isKindOfClass:NSDictionary.class] ? m[@"values"] : nil;
  auto from = [](NSDictionary *d, NSString *key, double lo, double hi, double def) { NSNumber *y = d[key]; const double z = [y isKindOfClass:NSNumber.class] ? y.doubleValue : def; return !std::isfinite(z) ? def : z < lo ? lo : z > hi ? hi : z; }; auto x = [&](NSString *key, double lo, double hi, double def) { return from(m, key, lo, hi, def); };
  Command c{ Command::Add }; c.p.id = (int)x(@"id", 0, 1e9, 0);
  if ([k isEqual:@"add"]) { c.x = x(@"u", 0.01, 0.99, 0.2); c.y = x(@"v", 0, 0.999, 0.5); c.a = (int)x(@"type", -1, 6, -1); }
  else if ([k isEqual:@"remove"]) c.kind = Command::Remove; else if ([k isEqual:@"clear"]) c.kind = Command::Clear; else if ([k isEqual:@"capture"]) c.kind = Command::Capture; else if ([k isEqual:@"shuffle"]) c.kind = Command::Shuffle; else if ([k isEqual:@"free"]) c.kind = Command::Free;
  else if ([k isEqual:@"touch"]) { c.kind = Command::Touch; c.a = (int)x(@"tid", -1e9, 1e9, 0); c.on = x(@"on", 0, 1, 0) > 0.5; c.x = x(@"u", 0.001, 0.99, 0.2); c.y = x(@"v", 0, 0.999, 0.5); }
  else if ([k isEqual:@"note"]) { const bool midi = m[@"midi"] != nil; c.kind = midi ? Command::Note : Command::Degree; c.x = midi ? x(@"midi", 0, 127, 60) : x(@"deg", 0, 40, 0); c.y = x(@"vel", 0, 1, 0.8); }
  else if ([k isEqual:@"seed"]) { [self plantSeed:(NSInteger)x(@"seed", 1, 9999, 1)]; return; }
  else if ([k isEqual:@"use"] || [k isEqual:@"kinds"] || [k isEqual:@"own"]) {                                                       // ticked: instruments in Mixed, plants that may grow, notes in your own scale
    auto bits = [&](NSString *key, int n) { int b = 0; NSArray *a = m[key]; if ([a isKindOfClass:NSArray.class]) for (NSNumber *y in a) if ([y isKindOfClass:NSNumber.class] && y.intValue >= 0 && y.intValue < n) b |= 1 << y.intValue; return b; };
    if ([k isEqual:@"use"]) _kernel->value[MixedParam] = bits(@"mixed", 13) & 0x1FEF; else if ([k isEqual:@"own"]) _kernel->value[OwnParam] = bits(@"own", 12) | 1; else { const int b = bits(@"kinds", 7); _kernel->value[KindsParam] = b ? b : 127; } return;
  }
  else if ([k isEqual:@"set"] && vs) {
    c.kind = Command::Set; struct F { NSString *n; Field f; double lo, hi; double *to; } fs[] = { { @"u", HasU, 0.01, 0.99, &c.p.u }, { @"v", HasV, 0, 0.999, &c.p.v }, { @"size", HasSize, 0, 1, &c.p.size }, { @"level", HasLevel, 0, 1, &c.p.level }, { @"prob", HasProb, 0, 1, &c.p.prob }, { @"renew", HasRenew, 0, 1, &c.p.renew }, { @"pan", HasPan, 0, 1, &c.p.pan } };
    for (auto &f : fs) if (vs[f.n]) { *f.to = from(vs, f.n, f.lo, f.hi, f.lo); c.has |= f.f; }
    if (vs[@"type"]) { c.p.type = (int)from(vs, @"type", 0, 6, 0); c.has |= HasType; } if (vs[@"len16"]) { c.p.len16 = (int)from(vs, @"len16", 1, 16, 8); c.has |= HasLen; } if (vs[@"mute"]) { c.p.mute = from(vs, @"mute", 0, 1, 0) > 0.5; c.has |= HasMute; }
    NSArray *pat = vs[@"pat"]; if ([pat isKindOfClass:NSArray.class]) { for (NSUInteger j = 0; j < 16 && j < pat.count; j++) if ([pat[j] isKindOfClass:NSNumber.class]) c.p.pat[j] = [pat[j] intValue] != 0; c.has |= HasPat; }
  } else return;
  _kernel->send(c);
}
- (void)addPlantAt:(double)u height:(double)v type:(NSInteger)type { Command c{ Command::Add }; c.x = u; c.y = v; c.a = (int)type; _kernel->send(c); }
- (void)removePlant:(NSInteger)i { Command c{ Command::Remove }; c.p.id = (int)i; _kernel->send(c); }
- (void)clearPlants { _kernel->send(Command{ Command::Clear }); }
- (void)plantSeed:(NSInteger)seed {
  double v[ParamCount]; for (int i = 0; i < ParamCount; i++) v[i] = _kernel->value[i]; const double key = v[Root], scale = v[Scale]; seedling((int)seed, v); if (scale > 4.5) { v[Root] = key; v[Scale] = scale; }       // your own scale stays, in its key
   if (v[VoiceKind] != 4 && !((int)_kernel->value[MixedParam].load() >> (int)v[VoiceKind] & 1)) v[VoiceKind] = 4;
  for (int i = 0; i < ParamCount; i++) [_tree parameterWithAddress:i].value = (AUValue)v[i]; [_tree parameterWithAddress:SeedParam].value = seed; [self clearPlants];
}

- (NSDictionary<NSString *, id> *)fullState {
  NSMutableDictionary *d = [NSMutableDictionary dictionaryWithDictionary:[super fullState] ?: @{}], *v = [NSMutableDictionary dictionary]; for (AUParameter *p in _tree.allParameters) v[p.identifier] = @(p.value); v[@"mixed"] = @(_kernel->value[MixedParam].load()); v[@"kinds"] = @(_kernel->value[KindsParam].load()); v[@"own"] = @(_kernel->value[OwnParam].load());
  d[GardenKey] = @{ @"version": @1, @"values": v, @"plants": [self plants] }; return d;
}
- (void)setFullState:(NSDictionary<NSString *, id> *)d {
  [super setFullState:d]; NSDictionary *g = d[GardenKey]; if (![g isKindOfClass:NSDictionary.class]) return; NSDictionary *v = g[@"values"]; NSArray *a = g[@"plants"];
  if ([v isKindOfClass:NSDictionary.class]) for (AUParameter *p in _tree.allParameters) { NSNumber *x = v[p.identifier]; if ([x isKindOfClass:NSNumber.class]) p.value = x.floatValue; }
  if ([v isKindOfClass:NSDictionary.class] && [v[@"mixed"] isKindOfClass:NSNumber.class]) { const int b = [v[@"mixed"] intValue]; _kernel->value[MixedParam] = b & 0x1FEF; }
  if ([v isKindOfClass:NSDictionary.class]) { NSNumber *c = v[@"kinds"], *o = v[@"own"]; const int b = [c isKindOfClass:NSNumber.class] ? c.intValue & 127 : 127, w = [o isKindOfClass:NSNumber.class] ? o.intValue & 4095 : 0; _kernel->value[KindsParam] = b ? b : 127; _kernel->value[OwnParam] = w; }      // a session from before has neither
  if (![a isKindOfClass:NSArray.class]) return; PlantState s[MAX_PLANTS]{}; int n = 0;
  for (NSDictionary *q in a) {
    if (n == MAX_PLANTS || ![q isKindOfClass:NSDictionary.class]) continue; auto x = [&](NSString *key, double lo, double hi) { NSNumber *y = q[key]; const double z = [y isKindOfClass:NSNumber.class] ? y.doubleValue : lo; return z < lo ? lo : z > hi ? hi : z; };
    PlantState &o = s[n++]; o.id = n; o.type = (int)x(@"type", 0, 6); o.len16 = (int)x(@"len16", 1, 16); o.u = x(@"u", 0.01, 0.99); o.v = x(@"v", 0, 0.999); o.size = x(@"size", 0, 1); o.level = x(@"level", 0, 1); o.prob = x(@"prob", 0, 1); o.renew = x(@"renew", 0, 1); o.pan = x(@"pan", 0, 1); o.grow = x(@"grow", 0.05, 1); o.held = x(@"held", 0, 1) > 0.5; o.mute = x(@"mute", 0, 1) > 0.5; o.wait = true;
    NSArray *pat = q[@"pat"]; if ([pat isKindOfClass:NSArray.class]) for (NSUInteger j = 0; j < 16 && j < pat.count; j++) if ([pat[j] isKindOfClass:NSNumber.class]) o.pat[j] = [pat[j] intValue] != 0;
  }
  os_unfair_lock_lock(&_kernel->lock); memcpy(_kernel->plants, s, sizeof s); _kernel->nPlants = n; _kernel->picture.fresh = true; os_unfair_lock_unlock(&_kernel->lock);                     // kept for when the sound starts
  if (self.renderResourcesAllocated) { [self clearPlants]; for (int i = 0; i < n; i++) { Command c{ Command::Restore }; c.p = s[i]; _kernel->send(c); } }
}
@end
