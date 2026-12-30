# Botanical Garden for iPad (AUv3)

[Botanical Garden](https://github.com/victorobergmusic/botanical-garden) as a plugin for hosts such as AUM. As an effect, whatever plays above it flows into the stream, and the plants drink from it. As an instrument, the garden plays by itself or from MIDI.

## Where it stands

- [x] The sound engine in C++, the same as the web version sample by sample
- [ ] The effect plugin, with sliders
- [ ] The garden on screen
- [ ] The instrument plugin

## What is where

- `engine/`: the engine. No dependencies, and no memory is allocated while it plays.
- `reference/engine.js`: the web version's engine, which the port is held against.
- `tests/compare.js`: plays the same music on both and compares every sample.
- `tests/host.cpp`: sample rates, block sizes, tempo and jumps, as a host would send them.

```
g++ -std=c++17 -O2 tests/play.cpp engine/Garden.cpp -o play && node tests/compare.js ./play
g++ -std=c++17 -O2 tests/host.cpp engine/Garden.cpp -o host && ./host
```

Not in the plugin yet: your own sampled sounds, recording and video. Hosts do the recording.
