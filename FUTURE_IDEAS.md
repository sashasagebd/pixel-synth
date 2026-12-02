# Future ideas

Ideas that are out of scope for v1 but worth revisiting. See [DESIGN.md](DESIGN.md) for the current plan.

## FM synth engine

A second synth engine alongside the v1 subtractive one. One oscillator modulates another's frequency, which gives bell, electric-piano, metallic and glassy tones that subtractive synthesis struggles with.

- **Why not v1:** it needs its own controls (operator ratios, modulation index, per-operator envelopes) and presets, roughly doubling the synth work.
- **How it fits:** the synth sits behind the `SynthEngine` interface in `src/audio/synth.ts`, so an FM engine can be added as another implementation. Tracks would need to store which engine they use, and the project format would need a version bump.
