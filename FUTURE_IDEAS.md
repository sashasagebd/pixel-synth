# Future ideas

Ideas that are out of scope for v1 but worth revisiting. See [DESIGN.md](DESIGN.md) for the current plan. Ideas that become milestones are removed from here.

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

## Odd pattern lengths (polymeter)

Patterns of any step count (5, 7, 13 steps) that drift against each other, instead of whole bars.

- **Why not v1:** whole-bar lengths (1 to 4) cover most music and keep the UI simple.
- **How it fits:** each track already loops at its own length in the scheduler; this would allow lengths that aren't multiples of a bar.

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

## Record a performance (real-time audio export)

Record exactly what comes out of the speakers while playing, including the live input, knob tweaks and keyboard playing, to WAV or MP3.

- **Why not v1:** the offline export covers the project itself and is much faster; this is a "record a jam" feature. Considered 2026-12-02 alongside audio export.
- **How it fits:** tap the master bus with a MediaStreamDestination or a recording worklet, then reuse the WAV and MP3 encoders from audio export.

## Tutorial panel

A tutorial or help panel that can be pulled out when wanted (from the dock or a header button), walking through the basics: click steps, press PLAY, add a drum kit, open the synth editor.

- **Why not v1:** the first visit is kept plain on purpose (one empty synth track). Data is per browser, so returning users often arrive looking like first-timers; a demo project or pop-up hint would crowd them. Decided 2026-12-02.
- **How it fits:** a global window type like Settings, loaded on demand, so it costs nothing until opened.

## After-take choice: ask every time, or a default

Milestone 9 asks after every recorded take: KEEP (library only), PUT ON KIT, or DISCARD. Once it's been used for a while, this may be better as a default (e.g. always put on a kit, with an undo or a DISCARD button on the new track) instead of a dialog every time.

- **Why not v1:** start with asking, which is flexible and makes bad takes painless; decide from real use. Flagged 2026-12-03.
- **How it fits:** a setting in the input's Sound window (AFTER A TAKE: ASK / KEEP / PUT ON KIT), with the dialog as the ASK option.

## Latency NUDGE for recorded takes

A small setting (in milliseconds) in the input window that moves in-time takes earlier or later, for setups where the delay the browser reports is wrong and takes sit slightly off the beat.

- **Why not now:** in-time takes lined up with the beat in hands-on testing (2026-12-03), using the reported latency alone. Mentioned while planning Milestone 9.
- **How it fits:** added to the latency in `TakeRecorder` before `takeFrames`; saved per browser like the input device, since it depends on the hardware.

## FX return strips in the mixer

Strips in the Mixer window for the shared delay and reverb, setting how loud each effect comes back into the mix (with a meter).

- **Why not now:** the per-track sends cover most of it; decided 2026-12-03 while planning the Mixer window (Milestone 11).
- **How it fits:** a return gain after each shared effect in `SharedFx`, saved with the effect settings; the strips reuse the mixer's fader and meter.

## FM with true operator feedback

The FM engine's modulator modulating itself sample by sample, for DX-style grit and growl.

- **Why not now:** the browser's built-in nodes add about 3 ms of delay to any loop, so real feedback needs our own oscillators in an AudioWorklet, with voices, envelopes, mono and glide rebuilt on the audio thread (2-3x the work of the built-in-node engine). Decided 2026-12-03 while planning Milestone 12; the modulator WAVE gives some of the grit meanwhile.
- **How it fits:** replaces the FM engine's insides behind the same `SynthEngine` interface and the same Sound window, adding a FEEDBACK knob.

## 4-operator FM with algorithms

DX7 / Ableton Operator style: four operators, each with ratio, level and envelope, and an algorithm picker for how they connect.

- **Why not now:** around 25 knobs, four envelopes and an algorithm diagram don't fit compact pixel windows well and need good presets to be usable; several times the work of the 2-operator engine. Decided 2026-12-03 while planning Milestone 12.
- **How it fits:** a third engine behind `SynthEngine`, best built on the worklet from "FM with true operator feedback".

## Long audio clips on the song timeline

Long recordings (a full guitar part, vocals) placed as clips on the song timeline, instead of only kit samples of up to 2 minutes.

- **Why not now:** the arrangement (Milestone 13) comes first; long audio needs a new `audio` track kind and streaming or chunked playback past the 2-minute sample limit. Decided 2026-12-03 to be its own milestone after 13; not in the 14 to 23 plan, so it comes after those unless moved up.
- **How it fits:** clips positioned in ticks like pattern clips; recordings from the input (Milestone 9) could land straight on a lane.

## Time signatures

Beats per bar for the whole project (3/4, 6/8, 7/8 and so on), not changing mid-song.

- **Why not now:** 4/4 is assumed in many places (`BEATS_PER_BAR`: bar lengths, the step grid, the ruler, the count-in, recording), so it's a bigger change than it looks, for music most users write in 4/4. Considered for the 2026-12-03 plan and parked.
- **How it fits:** a project field replacing the `BEATS_PER_BAR` constant, read wherever bars are counted; older projects default to 4/4.

## Per-track compressor

A compressor per track (threshold, ratio, attack, release, makeup), for taming drums or making a bass sit steady.

- **Why not now:** Milestone 16 adds a master limiter and a per-track EQ, which cover most of the need with fewer knobs. Decided 2026-12-03 while planning milestones 14 to 23.
- **How it fits:** the browser's built-in compressor node as an insert in the track's channel strip, after the EQ; knobs in the Sound window or the mixer, wherever the EQ ends up.

## Tuning note recording

Milestone 15 works well in first use (2026-12-03); the user flagged it for tuning later, after more real playing. Things to look at then:

- **Snapping:** milestone 17 adds REC: SNAP / FREE per synth track; a quantize strength (partly towards the grid), or a QUANTIZE command for free notes, may follow from use.
- **Timing:** MIDI messages carry their own timestamps; using them instead of the time they're handled would be a few milliseconds tighter. A latency NUDGE (as for input takes) if recordings sit slightly early or late on some setups.
- **Feedback while recording:** the count-in isn't shown (the position reads 1.1; only the clicks tell); the sequencer could follow the playing bar while recording, so live notes on other bars are seen; a held note could be written at once instead of on release.
- **Passes:** each loop pass is one undo step; a note held across the loop's start lands in the pass it started in.

- **Why not now:** it works; these are refinements best chosen from real use. Flagged 2026-12-03.
- **How it fits:** all in `audio/noteRecorder.ts` (timing, passes), `state/noteRecording.ts` (snapping) and the Sequencer's live drawing.

## MIDI in only one tab

Every open tab with the app receives MIDI, so a second tab (another copy, or the live site next to the dev site) plays along: notes on two tracks, a doubled, phasey sound. Found 2026-12-03.

- **Why not now:** easy to avoid by closing the other tab; the fix has a trade-off. Ignoring MIDI in hidden tabs helps for tabs in one window, but a tab in another visible window would still listen; listening only while the window has focus would stop MIDI whenever another app is focused.
- **How it fits:** a check in App's MIDI handler (`document.hidden`), or a same-site BroadcastChannel so only the most recently used tab listens (different addresses, like the dev and live sites, can't see each other).

## A second LFO

LFO 2 on synth tracks, with its own wave, rate, target and depth (milestone 19 has one). Asked for 2026-12-03 while planning milestone 19.

- **Benefits:** two movements at once, e.g. vibrato on pitch plus a slow filter sweep, or autopan plus a tremolo; one LFO synced to the bars and one free-running for drift; or one LFO's TRIG on (a per-note wobble) and the other's off (a sweep across the bar). It's the most common reason people outgrow a single-LFO synth.
- **Why not now:** one LFO covers vibrato, wobble, tremolo and autopan; a second doubles the knobs in a Sound window that's already full. Decide from use.
- **How it fits:** the LFO is a self-contained block (settings and audio graph); a second is another instance with its own section (or LFO 1 / LFO 2 tabs to save room).

## LFO extras: random wave and fade-in

A random (sample-and-hold) wave that jumps to a new value each cycle, and a DELAY / fade-in so vibrato starts after a note has sounded for a moment.

- **Why not now:** the browser's oscillators have no random wave (it needs values booked ahead on the audio clock, or a worklet), and a fade-in only makes sense with TRIG on. Deferred 2026-12-03 while planning milestone 19.
- **How it fits:** random as a fifth WAVE; DELAY as a knob that ramps the depth in per note.

## Automation per pattern

Knob moves stored in a pattern (groovebox style), so they play in LOOP mode too and repeat with the pattern, alongside milestone 20's song-timeline lanes. Asked for 2026-12-03 in the milestone 20 interview.

- **Why not now:** milestone 20 starts with the song timeline only; patterns are at most 4 bars, and repeating movement inside a pattern is mostly covered by the LFO (synced, TRIG). Decide once song automation has been used.
- **How it fits:** a pattern would carry lanes in ticks like its notes, using the same lane model, drawing and playback as song automation; where both exist, the song lane would win while SONG plays.

## Other views of long patterns in the step sequencer

Milestone 21 shows long patterns one bar at a time with paged BAR tabs (8 per page, ◀ ▶). Alternatives, to revisit once long patterns are in use: a grid that scrolls sideways through the whole pattern (like the piano roll), several bars side by side when the window is wide, or a small overview strip of all bars (with notes drawn in) to jump around. Asked for 2026-12-03: "start with pages, but mark this for potential rework".

- **Why not now:** pages keep the steps big and clickable at any window size and change the least; the piano roll already shows the whole pattern for editing long parts.
- **How it fits:** only the sequencer's view changes (which bars it draws, and how you move between them); the data is ticks, so any of these is a view on the same pattern.

## Piano roll: draw only the visible bars

The piano roll draws a grid line element for every step across the whole pattern, scrolled out of view or not: about 1,000 at 64 bars, but about 16,000 at the 999-bar limit (Milestone 21), which would make the window sluggish to scroll and redraw. Draw only the bars on screen (plus a margin), recalculated while scrolling, as native apps like FL Studio do. Noted 2026-12-03 when asked whether long patterns are expensive.

- **Why not now:** for realistic lengths (up to ~64-128 bars) the cost is unnoticeable; notes and playback don't depend on pattern length at all, only the grid lines do.
- **How it fits:** only `ui/PianoRoll.tsx` changes: compute the visible tick range from the scroll position and zoom, and render lines, bar numbers and notes for that range. The canvas keeps its full width so scrolling and the ruler stay as they are.

## Sampler: key zones (multi-sampling)

Different samples for different key ranges on one SMP track (low, mid and high notes of a real instrument), as sample libraries do. Considered 2026-12-03 in the milestone 23 interview.

- **Why not now:** it needs a zone editor (which sample covers which keys, root per zone, maybe velocity layers): a big piece of UI. One sample per track covers most uses in a groovebox.
- **How it fits:** the SMP sound would hold a list of zones (sample id, root, key range) instead of one sample; voices pick their zone at note start. Loop and start would move per zone.

## Sampler: loop with a release tail, PUT ON SAMPLER, time-stretch

Smaller sampler extras left out of milestone 23 (2026-12-03): on release, leave the loop and play on to the sample's end (natural decays after a sustain loop); a PUT ON SAMPLER choice in the after-take dialog (a new SMP track playing the take); keeping a sample's length the same at every pitch (time-stretch).

- **Why not now:** the sustain loop, the library picker and dropping files cover getting samples in and holding them; time-stretch is expensive to do well in the browser.
- **How it fits:** the tail is a second loop mode on the voice; PUT ON SAMPLER mirrors PUT ON KIT (`addTakeTrack`); time-stretch would be a granular voice mode.

