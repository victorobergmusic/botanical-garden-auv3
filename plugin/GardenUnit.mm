#import "GardenUnit.h"
#import "Kernel.hpp"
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
}

- (instancetype)initWithComponentDescription:(AudioComponentDescription)d options:(AudioComponentInstantiationOptions)o error:(NSError **)err {
  if (!(self = [super initWithComponentDescription:d options:o error:err])) return nil;
  _kernel = std::make_unique<Kernel>();
  AVAudioFormat *f = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:2];
  _in = [[AUAudioUnitBus alloc] initWithFormat:f error:err]; _out = [[AUAudioUnitBus alloc] initWithFormat:f error:err]; if (!_in || !_out) return nil;
  _ins = [[AUAudioUnitBusArray alloc] initWithAudioUnit:self busType:AUAudioUnitBusTypeInput busses:@[_in]];
  _outs = [[AUAudioUnitBusArray alloc] initWithAudioUnit:self busType:AUAudioUnitBusTypeOutput busses:@[_out]];
  self.maximumFramesToRender = 4096; [self buildParameters]; return self;
}

- (void)buildParameters {
  NSArray *keys = @[@"C", @"C#", @"D", @"D#", @"E", @"F", @"F#", @"G", @"G#", @"A", @"A#", @"B"], *scales = @[@"Minor pentatonic", @"Major pentatonic", @"Dorian", @"Lydian", @"Open"];
  NSArray *voices = @[@"Piano", @"String", @"Kalimba", @"Flute", @"Mixed", @"Sine", @"Analog", @"Pad", @"Bowl", @"Claves", @"Tingsha", @"Log drum", @"Rattle"];
  const AudioUnitParameterOptions rw = kAudioUnitParameterFlag_IsReadable | kAudioUnitParameterFlag_IsWritable; NSMutableArray *all = [NSMutableArray array];
  auto add = [&](NSString *k, NSString *n, AUParameterAddress a, double lo, double hi, AudioUnitParameterUnit u, NSArray *names, double def) { AUParameter *p = [AUParameterTree createParameterWithIdentifier:k name:n address:a min:lo max:hi unit:u unitName:nil flags:rw valueStrings:names dependentParameters:nil]; p.value = def; [all addObject:p]; };
  for (int i = 0; i < ParamCount; i++) {
    const ParamInfo &q = PARAMS[i]; NSArray *names = i == Root ? keys : i == Scale ? scales : i == VoiceKind ? voices : nil;
    add(@(q.name), @(q.label), i, q.min, q.max, names ? kAudioUnitParameterUnit_Indexed : i == MistLast ? kAudioUnitParameterUnit_Boolean : i == Tempo ? kAudioUnitParameterUnit_BPM : kAudioUnitParameterUnit_Generic, names, _kernel->value[i]);
  }
  add(@"seed", @"Seed", SeedParam, 0, 9999, kAudioUnitParameterUnit_Generic, nil, 338); add(@"auto", @"Self-seeding", AutoParam, 0, 1, kAudioUnitParameterUnit_Boolean, nil, 1); add(@"along", @"Ensemble joins", AlongParam, 0, 1, kAudioUnitParameterUnit_Boolean, nil, 0);
  _tree = [AUParameterTree createTreeWithChildren:all]; Kernel *k = _kernel.get();
  _tree.implementorValueObserver = ^(AUParameter *p, AUValue v) { if (p.address < KernelParamCount) k->value[p.address] = v; };
  _tree.implementorValueProvider = ^AUValue(AUParameter *p) { return p.address < KernelParamCount ? k->value[p.address].load() : 0; };
}
- (AUParameterTree *)parameterTree { return _tree; }
- (void)setParameterTree:(AUParameterTree *)t {}
- (AUAudioUnitBusArray *)inputBusses { return _ins; }
- (AUAudioUnitBusArray *)outputBusses { return _outs; }
- (NSArray<NSNumber *> *)channelCapabilities { return @[@2, @2]; }
- (BOOL)supportsUserPresets { return YES; }
- (NSTimeInterval)tailTime { return 8; }
- (void)setShouldBypassEffect:(BOOL)b { _kernel->bypass = b; }
- (BOOL)shouldBypassEffect { return _kernel->bypass; }

- (BOOL)allocateRenderResourcesAndReturnError:(NSError **)err {
  if (_in.format.sampleRate != _out.format.sampleRate || _in.format.channelCount != 2 || _out.format.channelCount != 2) { if (err) *err = [NSError errorWithDomain:NSOSStatusErrorDomain code:kAudioUnitErr_FormatNotSupported userInfo:nil]; return NO; }
  if (![super allocateRenderResourcesAndReturnError:err]) return NO;
  _buffers.assign((size_t)self.maximumFramesToRender * 4, 0); _music = self.musicalContextBlock; _transport = self.transportStateBlock; _kernel->prepare(_out.format.sampleRate); return YES;
}
- (void)deallocateRenderResources { [super deallocateRenderResources]; _music = nil; _transport = nil; }

- (AUInternalRenderBlock)internalRenderBlock {
  Kernel *k = _kernel.get(); std::vector<float> *buf = &_buffers; AUHostMusicalContextBlock __strong *music = &_music; AUHostTransportStateBlock __strong *transport = &_transport;
  return ^AUAudioUnitStatus(AudioUnitRenderActionFlags *flags, const AudioTimeStamp *ts, AUAudioFrameCount n, NSInteger bus, AudioBufferList *out, const AURenderEvent *events, AURenderPullInputBlock pull) {
    const size_t max = buf->size() / 4; if (!k->engine || n > max) return kAudioUnitErr_TooManyFramesToProcess; if (!pull) return kAudioUnitErr_NoConnection;
#if defined(__aarch64__)
    uint64_t fp; __asm__ volatile("mrs %0, fpcr" : "=r"(fp)); __asm__ volatile("msr fpcr, %0" : : "r"(fp | (1ull << 24)));     // vanishing numbers count as zero
#endif
    float *b = buf->data(); struct { AudioBufferList l; AudioBuffer second; } in; in.l.mNumberBuffers = 2;
    for (int c = 0; c < 2; c++) in.l.mBuffers[c] = { 1, (UInt32)(n * sizeof(float)), b + c * max };
    AudioUnitRenderActionFlags pf = 0; AUAudioUnitStatus st = pull(&pf, ts, n, 0, &in.l);
    if (st == noErr) {
      for (const AURenderEvent *e = events; e; e = e->head.next) {
        if (e->head.eventType == AURenderEventParameter || e->head.eventType == AURenderEventParameterRamp) { if (e->parameter.parameterAddress < KernelParamCount) k->value[e->parameter.parameterAddress] = e->parameter.value; }
        else if (e->head.eventType == AURenderEventMIDI && e->MIDI.length == 3 && (e->MIDI.data[0] & 0xF0) == 0x90 && e->MIDI.data[2]) k->engine->note(e->MIDI.data[1], e->MIDI.data[2] / 127.0);
      }
      float *o[2]; for (int c = 0; c < 2; c++) { AudioBuffer &q = out->mBuffers[c < (int)out->mNumberBuffers ? c : 0]; if (!q.mData) q.mData = b + (2 + c) * max; q.mDataByteSize = (UInt32)(n * sizeof(float)); o[c] = (float *)q.mData; }
      double tempo = 0, beat = 0; bool moving = false; AUHostTransportStateFlags tf = 0; if (*transport && (*transport)(&tf, nil, nil, nil)) moving = (tf & AUHostTransportStateMoving) != 0; const bool has = *music && (*music)(&tempo, nil, nil, &beat, nil, nil);
      const float *il = (const float *)in.l.mBuffers[0].mData, *ir = (const float *)in.l.mBuffers[1].mData;
      if (k->bypass) { memmove(o[0], il, n * sizeof(float)); memmove(o[1], ir, n * sizeof(float)); } else k->process(il, ir, o[0], out->mNumberBuffers > 1 ? o[1] : nullptr, (int)n, has ? tempo : 0, has && moving ? beat : -1);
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
- (float)takeLevel { os_unfair_lock_lock(&_kernel->lock); const float l = _kernel->level; _kernel->level = 0; os_unfair_lock_unlock(&_kernel->lock); return l; }
- (void)addPlantAt:(double)u height:(double)v type:(NSInteger)type { Command c{ Command::Add }; c.x = u; c.y = v; c.a = (int)type; _kernel->send(c); }
- (void)removePlant:(NSInteger)i { Command c{ Command::Remove }; c.p.id = (int)i; _kernel->send(c); }
- (void)clearPlants { _kernel->send(Command{ Command::Clear }); }
- (void)plantSeed:(NSInteger)seed {
  double v[ParamCount]; for (int i = 0; i < ParamCount; i++) v[i] = _kernel->value[i]; const double tempo = v[Tempo]; seedling((int)seed, v); v[Tempo] = tempo; for (int i : { Rain, Nature, Direct }) v[i] = _kernel->value[i];
  for (int i = 0; i < ParamCount; i++) [_tree parameterWithAddress:i].value = (AUValue)v[i]; [_tree parameterWithAddress:SeedParam].value = seed; [self clearPlants];
}

- (NSDictionary<NSString *, id> *)fullState {
  NSMutableDictionary *d = [NSMutableDictionary dictionaryWithDictionary:[super fullState] ?: @{}], *v = [NSMutableDictionary dictionary]; for (AUParameter *p in _tree.allParameters) v[p.identifier] = @(p.value);
  d[GardenKey] = @{ @"version": @1, @"values": v, @"plants": [self plants] }; return d;
}
- (void)setFullState:(NSDictionary<NSString *, id> *)d {
  [super setFullState:d]; NSDictionary *g = d[GardenKey]; if (![g isKindOfClass:NSDictionary.class]) return; NSDictionary *v = g[@"values"]; NSArray *a = g[@"plants"];
  if ([v isKindOfClass:NSDictionary.class]) for (AUParameter *p in _tree.allParameters) { NSNumber *x = v[p.identifier]; if ([x isKindOfClass:NSNumber.class]) p.value = x.floatValue; }
  if (![a isKindOfClass:NSArray.class]) return; PlantState s[MAX_PLANTS]{}; int n = 0;
  for (NSDictionary *q in a) {
    if (n == MAX_PLANTS || ![q isKindOfClass:NSDictionary.class]) continue; auto x = [&](NSString *key, double lo, double hi) { NSNumber *y = q[key]; const double z = [y isKindOfClass:NSNumber.class] ? y.doubleValue : lo; return z < lo ? lo : z > hi ? hi : z; };
    PlantState &o = s[n++]; o.id = n; o.type = (int)x(@"type", 0, 6); o.len16 = (int)x(@"len16", 1, 16); o.u = x(@"u", 0.01, 0.99); o.v = x(@"v", 0, 0.999); o.size = x(@"size", 0, 1); o.level = x(@"level", 0, 1); o.prob = x(@"prob", 0, 1); o.renew = x(@"renew", 0, 1); o.pan = x(@"pan", 0, 1); o.grow = x(@"grow", 0.05, 1); o.held = x(@"held", 0, 1) > 0.5; o.mute = x(@"mute", 0, 1) > 0.5; o.wait = true;
    NSArray *pat = q[@"pat"]; if ([pat isKindOfClass:NSArray.class]) for (NSUInteger j = 0; j < 16 && j < pat.count; j++) if ([pat[j] isKindOfClass:NSNumber.class]) o.pat[j] = [pat[j] intValue] != 0;
  }
  os_unfair_lock_lock(&_kernel->lock); memcpy(_kernel->plants, s, sizeof s); _kernel->nPlants = n; os_unfair_lock_unlock(&_kernel->lock);                     // kept for when the sound starts
  if (self.renderResourcesAllocated) { [self clearPlants]; for (int i = 0; i < n; i++) { Command c{ Command::Restore }; c.p = s[i]; _kernel->send(c); } }
}
@end
