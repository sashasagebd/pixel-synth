# pixel-synth: design

Status (2026-12-03): v1 and milestones 9 to 13 are done, tested hands-on, and live at https://pixel-synth.sashasagebd.com. Milestones 14 to 23 are planned (see Next milestones).

This file holds what still steers new work: principles, the technical approach, binding decisions and the plan. The full write-ups of finished milestones, with the reasoning behind each detail, are in [HISTORY.md](HISTORY.md). Deferred ideas are in [FUTURE_IDEAS.md](FUTURE_IDEAS.md).

## Summary

A browser-based music tool between a live performance instrument and a compact groovebox: synth and drum tracks on a step sequencer, patterns arranged into a song, live audio input through the same effects. Built with React, Vite and TypeScript on the Web Audio API directly. Hosted as a static site on Cloudflare (Workers static assets).

## Guiding principles

- **Lightweight first.** Keeping the tool light is the top priority. Every feature should justify its cost in bundle size, memory, and CPU use. Prefer small dependencies, lazy-load anything large, and keep the audio thread free of UI work.
- **Blocky, pixel-art visual style.** Hard edges, a limited palette, blocky controls and meters, consistent across all screens. No smooth gradients or soft shadows.
- **A groovebox that does fewer things well, not a small DAW** (2026-12-03, when comparing with FL Studio). New features are measured against this.

## Goals

- Play a synth live, from the on-screen keyboard or a USB MIDI keyboard.
- Route a live audio input (guitar, mic) through the same effects, and record it into samples.
- Build multi-track loops with synth and drum tracks, and arrange them into songs.
- Let users import their own sound samples.
- Save and share work as exported files (project zips, WAV, MP3).
- Run smoothly in the browser by keeping the scope compact.

## Non-goals

- Plugin hosting, unlimited tracks, a full routing matrix, or audio waveform editing.
- Hosting or distributing copyrighted samples. Users bring their own files.
- Cloud accounts, collaboration, or server-side storage.
- Audio-reactive visuals beyond level meters.

(v1 also excluded automation lanes; they are now planned as Milestone 20.)

## What's built

One line each; details in [HISTORY.md](HISTORY.md).

1. Subtractive synth on the on-screen keyboard, with a level meter.
2. USB MIDI input (velocity, sustain pedal, hot-plugging). The sustain pedal hasn't been tried with real hardware yet.
2.5. Window system: free-placement grid, edge panels, dock, TIDY UP, palettes and fonts.
3. Step sequencer: chords, ties, accents, 1 to 4 bars, 8th/16th/triplet resolution, swing, own look-ahead scheduler.
4. Multi-track projects (up to 16): synth tracks, drum kits with user-defined rows, Tracks window, keyboard track.
4.5. Sound window with presets, shared delay and reverb with per-track sends, Effects window.
5. Sample library in IndexedDB; sample rows with tune, trim (on a waveform), reverse, one-shot or gate.
6. Input track: live audio through drive, delay and reverb, monitoring off by default.
7. Project export and import as zip files.
7.5. Audio export (WAV, MP3) by offline render.
8. Deployment, ABOUT window, link preview, keyboard focus, narrow-screen header.
9. Recording the live input into samples (FREE or IN TIME with count-in).
10. MONO, GLIDE and TB-303-style slide steps.
11. Mixer window: pan, sends, faders in dB, meters, clip lights, master strip.
12. FM synth engine (2 operators) beside the subtractive one.
13. Patterns A to P per track; Song window with pattern clips; LOOP / SONG playback and export.

## Technical approach

- **Stack:** React 19, Vite, TypeScript. No UI libraries.
- **Audio:** Web Audio API, with AudioWorklets where processing must happen on the audio thread. Our own look-ahead scheduler (`audio/scheduler.ts`): a timer in a small worker books notes about 100 ms ahead on the audio clock. Tone.js was measured and rejected for size.
- **MIDI:** Web MIDI API (needs HTTPS).
- **Audio input:** browser media-device APIs, routed into the Web Audio graph.
- **State:** one project model that both the UI and the audio engine read from. The audio engine is the source of truth for playback timing.
- **Persistence:** imported samples in IndexedDB (the app asks for persistent storage). The current project autosaves to localStorage, so a reload never loses work. UI preferences (window layout, palette, font) and hardware settings (input device) are kept in localStorage per browser, not in the project.
- **Hosting:** Cloudflare Workers with static assets, built from GitHub on every push to `main`, at **pixel-synth.sashasagebd.com** only (`workers.dev` and branch previews off in `wrangler.jsonc`).
- **Checks before deploy:** Cloudflare's build command is `npm run check` (lint, tests, build, size), so a failure blocks the deploy. No separate CI and no automated browser tests: audio and UI are checked by hand (headless Chrome, meters). Worth revisiting if the repo goes public or gets contributors.

## Browser support

Chromium (Chrome, Edge) only for now, because Web MIDI is best supported there. Other browsers are Milestone 23.

## Performance and latency

- **Size budget:** `npm run size` counts the first load (entry and static imports, JS + CSS gzipped). It warns above 125 KB and fails above 150 KB. Anything large or rarely used (MP3 encoder, alternative fonts, ABOUT, Mixer) is loaded on demand and reported separately. If space runs out, in order of effort: load more windows on demand, raise the cap, or switch React for Preact (saves 30 to 40 KB).
- **Latency:** the app adds nothing beyond the browser's low-latency mode (`latencyHint: 'interactive'`). Measured 2026-12-02 on Linux, Chrome, PipeWire: about 51 ms output latency by default, 43 ms with a 128-sample quantum. Measure on Windows and macOS before a wider release, and add a short "reducing latency" help note then. Dev builds accept `?latency=<seconds>`.

## Visual style

- Pixel or bitmap fonts only, at sizes that keep them crisp; one font for the whole UI. Default Sweetie 16 palette and Silkscreen at 16px; 8 palettes (one light) and 8 fonts in Settings, alternative fonts loaded only when picked.
- All colors from palette variables; every palette must work everywhere. Rules for building UI are in CLAUDE.md.

## Interface

- **App shell:** fixed header (project menu, transport), collapsible dock on the left (open window types, parked windows, TIDY UP), and a scrolling workspace.
- **Windows** snap to an 8px grid, never overlap (the one being dragged pushes others down), and can dock into left, right and bottom panels. At most 12 open. Contents adapt to the window's size instead of stretching. Layout is saved per browser.
- **Track windows** (sequencer, Sound) can open more than once, each with a track picker; **global windows** (keyboard, Tracks, Mixer, Song, Effects, Samples, MIDI, Settings, ABOUT) open once. Windows of a deleted track switch to another track or close.
- **Keyboard track:** double-click a track window's title bar; the on-screen and MIDI keyboards play that track, marked by an inverted tag.
- **First visit** stays plain (one empty synth track, no demo or pop-up).

## Binding decisions

Short versions of decisions that constrain new work. Dates and reasons are in HISTORY.md.

- **Project data** is tick-based (PPQ 96); the step grid is only a view, so a piano roll needs no new model. Bars are 4/4 (`BEATS_PER_BAR`). Everything loaded from outside goes through `parseProject`, which never throws; new fields get defaults when loaded, so older files keep working without a format version bump.
- **Patterns:** up to 16 (A to P) per synth or drum track, each 1 to 4 bars. A track's `notes` and `lengthBars` are always the *current* pattern; the other letters live in `patterns`. Resolution and sound stay per track.
- **Song:** saved in the project (`song`: clips, start marker, LOOP/SONG mode). Clips sit on whole bars, repeat by dragging their right edge, and don't overlap in a lane. LOOP plays each track's current pattern; SONG plays from the start marker to the end of the last clip, then stops. Playback goes through `notesInRange`.
- **Effects:** one shared delay and one shared reverb, with a send per track (starting at zero). Drive is per track. No per-track reverb (too expensive in the browser).
- **Mix:** volume, pan and master level are stored in the project and used by export. Pan sits after the fader and before the sends; the centre is exactly the track's level (`panGains` in `state/mix.ts`).
- **Synth:** the tone source is pluggable (`SynthEngine`), so filter, envelopes, voices, mono and glide are one shared code path. Each engine keeps its whole sound, so switching engines and back restores everything. Presets belong to an engine.
- **Mono and slides:** last-note priority with legato glide; a slide note glides into the next note without restarting the envelopes; in a chord step, a mono track plays the highest note.
- **Drum kits:** rows with any sound (built-in synthesized drums or samples), mapped to General MIDI drum notes. A new hit cuts off the row's previous hit.
- **Samples:** the original file is stored and exported; audio is decoded only for samples in use; at most 2 minutes each; identical files are stored once.
- **Input:** at most one input track; monitoring off by default; the browser's echo cancellation, noise suppression and auto gain are off. Recorded takes are 16-bit WAV, shifted by the reported latency when IN TIME, and always followed by a KEEP / PUT ON KIT / DISCARD choice.
- **Export:** audio export renders offline with the same instruments, samples, effects and mix as playback, and turns the mix down if it would clip. Live input isn't included. Project zips hold `project.json` and the original samples; window layout and theme are not included.
- **License:** none for now (all rights reserved). Opening up later stays easy; closing after an open release would not be.

## Next milestones (planned 2026-12-03)

In this order, after comparing the app with FL Studio (2026-12-03): protect the work first, then speed up note entry, then quick sound wins, then the bigger editors, then the extras. Each gets its own interview before it's built; the questions listed are for that interview, not decided. Big or rarely used parts (piano roll, automation, MIDI files) load on demand.

14. **Undo / redo.** *Built 2026-12-03, awaiting hands-on testing.* Decided 2026-12-03:
   - **Keys and buttons:** Ctrl+Z undoes; Ctrl+Shift+Z and Ctrl+Y redo. In text fields the browser's own text undo applies instead. UNDO / REDO buttons in the header next to PROJECT, greyed out when there's nothing to undo or redo.
   - **Everything in the project is undoable,** knobs, faders and tempo included, so a sound or mix you liked can be got back. One gesture (a knob drag, a clip drag) is one step. Works while playing.
   - **Navigation follows the undo:** which pattern a track shows, the keyboard track, LOOP / SONG and the song start marker are not undo steps of their own, but undoing an edit brings them back to how they were at that edit (e.g. switches to the pattern whose notes were changed), so an undo is never invisible.
   - **A fading message says what changed** ("UNDO: DELETE TRACK", "REDO: MOVE CLIP"), and the button tooltips name the next step. Every kind of edit gets a short name.
   - **NEW and IMPORT are undoable steps:** Ctrl+Z afterwards brings the previous project back, with its earlier history behind it.
   - **History:** 100 steps, in memory only (a reload starts fresh). Unchanged parts of the project are shared between steps, so each step is cheap.
   - **Not covered:** window layout, theme, and the sample library (it's in IndexedDB, not the project). Deleting a sample keeps its confirm dialog; undoing past it brings back rows that point to the missing sample, shown as missing.
   - Builds on `projectStore.set`, which every project change already goes through.
   - Settled while building (2026-12-03): steps are **named by comparing the project before and after** (`describeChange` in `state/history.ts`), so no edit can go unrecorded or unnamed; fields added later are recorded as EDIT until they get a name. Names are short and say the track, e.g. "CUTOFF (BASS)", "NOTES B (DRUMS)", "MOVE CLIP". **What makes one step:** changes to the same thing during one pointer press (a drag), or less than a second apart without a new press (arrow keys); a knob turned back to where it started leaves no step. **Undo and redo are off while a take is recording** (it depends on the input track and, in time, the tempo); the buttons say so. The message hangs below the buttons, over the workspace, so the header never shifts.
   - **Undo shows where it changed** (added 2026-12-03 after first testing: undoing from another track or bar looked like nothing happened). A note edit brings a sequencer window to that track, bar tab and octave; a sound or send change brings a Sound window to its track. If no open window shows the track, the one used last switches (parked windows don't count, and no window is opened); mixer and Tracks changes need nothing, as those windows show every track. Ctrl+Z works while a dropdown (such as a window's track picker) has focus; only text fields keep their own undo. Added 3 KB to the first load (118.8 KB).
15. **Metronome and note recording.** A CLICK switch next to PLAY (reusing the milestone 9 click; never exported). A REC button records what's played on the keyboard track (on-screen or MIDI) into its current pattern, looping and adding notes on each pass; notes snap to the track's resolution; drum kits record into their rows. One take is one undo step.
   - *To decide:* add to the pattern or replace it? Count-in? LOOP mode only, or into song clips too? (Snapping stays on until the piano roll exists, since the step grid can't show free timing.)
16. **Mix polish: limiter, EQ, stem export.** A master limiter in playback and export, so the mix doesn't clip. A 3-band EQ (LOW, MID, HIGH) per track. Stem export: one WAV per track, in a zip, from Export audio.
   - *To decide:* limiter on by default (it slightly changes how existing projects sound)? EQ on the mixer strips or in the Sound window?
17. **Piano roll.** A track window (tag PNO): full pitch range, zoom, snap (off, step, beat), draw, move, resize, box select, a velocity lane, slide marks. Edits the same pattern as the step grid; both can be open at once. Lets note recording turn snapping off.
   - *To decide:* drum kits too? How does the step grid show notes that aren't on a step?
18. **Editing tools.** Notes: copy and paste, duplicate a selection, transpose (+-1, +-12), shift by a step, CLEAR a pattern. Patterns: optional names, shown on clips. Song: select several clips, copy and paste, Alt-drag to duplicate, insert or delete bars.
   - *To decide:* selection in the step grid too, or only the piano roll?
19. **LFO.** One per synth track, in the Sound window: wave, rate (Hz or synced to steps), depth, target (pitch, cutoff, volume, pan, FM amount).
   - *To decide:* one LFO per track (cheap, free-running) or per voice (restarts per note, costs more)? One LFO or two?
20. **Automation.** 20a: lanes under each track in the Song window; pick a parameter (any knob, plus volume, pan, sends) and draw points over bars; plays in SONG mode and in export. 20b: record knob moves while playing.
   - *To decide:* song-timeline automation (recommended) or per pattern, as in FL Studio? Tempo changes probably later (they complicate the scheduler and ruler).
21. **MIDI: knob learn and MIDI files.** Right-click a knob, LEARN, turn a hardware knob; mappings saved per browser. Export the song or patterns as .mid; import .mid into patterns.
   - *To decide:* patterns are at most 4 bars, so do longer imported parts become several patterns plus clips?
22. **Sampler engine.** A third ENGINE choice (SUB / FM / SMP) playing one sample across the keyboard, with a root note and loop points, sharing filter, envelopes, mono and glide via `SynthEngine`.
23. **Other browsers.** Test in Firefox and Safari; Safari has no Web MIDI, so hide MIDI there with a message, and fix what else breaks. Worth doing before sharing the link widely.

Time signatures were considered for this list and parked in FUTURE_IDEAS.md (2026-12-03).

## Open questions

- **License.** None for now (see Binding decisions).
- **Browser support beyond Chromium.** Milestone 23.
