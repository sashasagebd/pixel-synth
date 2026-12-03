# Future ideas

Ideas that are out of scope for v1 but worth revisiting. See [DESIGN.md](DESIGN.md) for the current plan.

## FM synth engine

A second synth engine alongside the v1 subtractive one. One oscillator modulates another's frequency, which gives bell, electric-piano, metallic and glassy tones that subtractive synthesis struggles with.

- **Why not v1:** it needs its own controls (operator ratios, modulation index, per-operator envelopes) and presets, roughly doubling the synth work.
- **How it fits:** the synth sits behind the `SynthEngine` interface in `src/audio/synth.ts`, so an FM engine can be added as another implementation. Tracks would need to store which engine they use, and the project format would need a version bump.

## Overlapping windows

Free-floating windows that can stack on top of each other, in addition to the v1 tiling grid.

- **Why not v1:** needs z-order, focus handling, and a way to find windows hidden behind others. Tiling covers the main need with less code.
- **How it fits:** the window model already stores position and size, so a floating mode could be added per window.

## Multiple keyboard windows

Several on-screen keyboards, each playing its own track.

- **Why not v1:** needs a per-keyboard track setting and a rule for which track the MIDI keyboard plays. v1 has one keyboard that plays the selected track.
- **How it fits:** the keyboard would become a track window like the sequencer.

## Hold / latch mode

A toggle that keeps notes sounding after the keys are released, until they are pressed again or the toggle is turned off. Useful for drones and pads, and for playing over a held chord without a sustain pedal.

- **Why not v1:** not needed for the core loop-building flow. Came up while testing MIDI unplug behavior (2026-12-02).
- **How it fits:** the synth already defers note-offs for the sustain pedal (`setSustain` in `src/audio/synth.ts`). A latch mode is a variant of that: a toggle in the keyboard window, plus a rule that pressing a latched note again releases it.

## Dock icons that expand into windows

When the dock gets cluttered, show windows as icons that expand into a full window on click or hover, instead of a list of labelled entries.

- **Why not v1:** the v1 dock has at most a handful of window types plus parked windows, and already collapses to a strip of tags.
- **How it fits:** the collapsed dock already shows each entry as a 3-letter tag; this would add a hover or click preview that pops the window out over the workspace.

## Slide / glide steps

A step option that glides the pitch into the next note, for acid-style basslines.

- **Why not v1:** needs a monophonic synth mode with portamento, which is a separate chunk of synth work.
- **How it fits:** a `slide` flag on notes; the scheduler would tell a mono voice to ramp its frequency instead of retriggering.

## Odd pattern lengths (polymeter)

Patterns of any step count (5, 7, 13 steps) that drift against each other, instead of whole bars.

- **Why not v1:** whole-bar lengths (1 to 4) cover most music and keep the UI simple.
- **How it fits:** each track already loops at its own length in the scheduler; this would allow lengths that aren't multiples of a bar.

## Mixer window

A mixing-desk view: vertical channel strips with faders, tall meters, mute/solo, and later pan and sends.

- **Why not v1:** the Tracks window already has volume, mute, solo and a meter per track.
- **How it fits:** volume, mute and solo live on the track and in the engine's channel strips (Milestone 4), so the mixer is just another view of the same data. Requested 2026-12-02: build Milestone 4 with this in mind.

## Sliders instead of knobs in the synth editor

An option to show synth parameters as horizontal sliders with values instead of knobs.

- **Why not v1:** knobs were chosen for the first version (more synth-like, more compact).
- **How it fits:** knob and slider would be two renderings of the same parameter control, so it could become a setting.

## Hi-hat choke groups

Rows in a drum kit that cut each other off, like a closed hat silencing a ringing open hat.

- **Why not v1:** not needed for the basic loop-building flow.
- **How it fits:** a `chokeGroup` number on kit rows; triggering a row fades out the other rows' voices in the same group.

## More effect options: second send or per-track delay

v1 has one shared delay and one shared reverb with a per-track send amount. If that turns out too limiting:

- **A second shared delay or reverb** (e.g. "short" and "long"), each with its own send knob per track. Covers different delay times or room sizes for different tracks while staying cheap.
- **Optional per-track delay** as an insert, for a track that needs its own delay time.
- Per-track reverb was considered and rejected for v1: reverb is the most expensive effect in the browser, and many of them hurt responsiveness.

**Why not v1:** shared effects with sends are light (cost doesn't grow with track count), keep mixes cohesive, and keep the editor small. Decided 2026-12-02.

## Audio tracks on a song timeline

Long recordings (a full guitar part, vocals) placed on a timeline that plays through a whole song, instead of loop patterns of up to 4 bars.

- **Why not v1:** needs an arrangement view (song timeline) and streaming or chunked playback for long audio; samples are capped at 2 minutes and play from kit rows. Came up 2026-12-02: a user may want to drop in a whole-song guitar part.
- **How it fits:** a new track kind (`audio`) with clips positioned in ticks on a timeline; the tick-based timing model already supports it.

## Record live input into a sample

Record the live audio input (Milestone 6) straight into the sample library, e.g. to capture a guitar riff and loop it. Once recorded, it's stored audio, so audio export (Milestone 7.5) includes it automatically.

- **Why not v1:** live input in v1 is for playing through the effects, not recording.
- **How it fits:** record from the input node with a MediaRecorder or worklet, then save through the same path as imported samples.

## Automatic feedback protection

If the live input's level jumps to maximum and stays there (a mic howling through speakers), mute monitoring and say why.

- **Why not v1:** a warning was chosen for now (2026-12-02); a loud, heavily driven guitar could trigger it by mistake, so it needs tuning.
- **How it fits:** the input already has its own meter before monitoring; the check would watch it.

## Several live inputs at once

More than one input track, e.g. guitar and vocal mic, or each input of a multi-channel interface.

- **Why not v1:** one input covers the main use; multi-channel interfaces need channel splitting and a per-track channel choice.
- **How it fits:** input tracks already carry their own device and level; the limit of one is a rule, not a structural constraint.

## Amp and cabinet simulation for the live input

Make a guitar or bass plugged in directly sound like it's going through an amp and speaker cabinet: preamp gain stages, tone controls (bass, mid, treble), and a cabinet filter (an impulse response or a modelled speaker curve).

- **Why not v1:** a sizeable DSP feature; v1's input has drive only. Many modern amps (Boss Katana, Fender Mustang, Positive Grid Spark, Yamaha THR) can also act as a USB interface and send their own amp sound, which covers this without simulation.
- **How it fits:** an insert on the input track between drive and the monitor switch; a cabinet IR could reuse the convolver approach of the shared reverb. Requested 2026-12-02.

## Auto-arrange windows

A button that packs all grid windows as tightly as possible toward the top of the workspace, closing gaps.

- **Why not v1:** placement is free (windows stay where dropped), chosen deliberately; packing is an occasional tidy-up, not a default.
- **How it fits:** the gravity compaction from the first window-system version (Milestone 2.5) did exactly this; it can return as a one-shot action. Requested 2026-12-02.

## Record a performance (real-time audio export)

Record exactly what comes out of the speakers while playing, including the live input, knob tweaks and keyboard playing, to WAV or MP3.

- **Why not v1:** the offline export covers the project itself and is much faster; this is a "record a jam" feature. Considered 2026-12-02 alongside audio export.
- **How it fits:** tap the master bus with a MediaStreamDestination or a recording worklet, then reuse the WAV and MP3 encoders from audio export.

## Tutorial panel

A tutorial or help panel that can be pulled out when wanted (from the dock or a header button), walking through the basics: click steps, press PLAY, add a drum kit, open the synth editor.

- **Why not v1:** the first visit is kept plain on purpose (one empty synth track). Data is per browser, so returning users often arrive looking like first-timers; a demo project or pop-up hint would crowd them. Decided 2026-12-02.
- **How it fits:** a global window type like Settings, loaded on demand, so it costs nothing until opened.
