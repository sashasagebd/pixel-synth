# pixel-synth: design

Status (2026-12-03): v1 and milestones 9 to 23 are done, tested hands-on, and live at https://pixel-synth.sashasagebd.com. Milestone 24 is planned (see Next milestones).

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
14. Undo / redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and header buttons), naming what changed and showing where.
15. Metronome (CLICK) and recording the keyboard into patterns (REC), shown live while held.
16. Master limiter (LIMIT), per-track EQ (LOW, MID, FREQ, HIGH), stem export.
17. Piano roll for synth tracks (SNAP, velocity lane), and REC SNAP / FREE per synth track.
18. Editing tools: copy / paste / duplicate notes and clips, whole-pattern MOVE / PITCH / CLEAR, pattern names, +BAR / -BAR.
19. LFO per synth track: PITCH / CUT / VOL / PAN / FM, SYNC and TRIG.
20. Automation: lanes on the song timeline (tracks and MASTER), played in SONG mode and exports; REC in SONG records knob moves into them.
21. Long patterns: up to 999 bars, growing with their notes (FL style); LEN - n +; paged BAR tabs.
22. MIDI knob learn (right-click a knob; track knobs follow the keyboard track) and MIDI file import / export.
23. Sampler engine (SMP): one sample across the keyboard with ROOT / DETECT, START and a sustain loop.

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

Chromium (Chrome, Edge) only for now, because Web MIDI is best supported there. Other browsers are Milestone 24.

## Performance and latency

- **Size budget:** `npm run size` counts the first load (entry and static imports, JS + CSS gzipped). It warns above 140 KB (raised from 125 KB on 2026-12-03: the app's own code is spread thin, so deferring more only saves a few KB) and fails above 150 KB. Anything large or rarely used (MP3 encoder, alternative fonts, ABOUT, Mixer) is loaded on demand and reported separately.
- **Lazy by default** (decided 2026-12-03, after several milestones ended with hunting for something to defer). **The core** (in the first load): the app shell and header (project menu button, transport, undo), the window system and dock, the audio engine with its scheduler, instruments, effects and recorders, the project model and store, the sequencer, keyboard and meters, and the small building blocks (Knob, Fader, Meter, Dialog). **Everything else loads when first opened:** windows other than those, dialogs and menus, editors (piano roll, Song), import / export, and anything big. New UI is written that way from the start (`lazy()` with a `Suspense` fallback, as in `windows/bodies.tsx`).
- **What the first load is made of** (`npm run size:report`, measured 2026-12-03 at 121 KB gz JS): React and ReactDOM about 67 KB (55%); the app's own code about 54 KB, spread over ~80 files, the largest the sequencer at 4 KB. So deferring more of the app only ever saves a few KB. Near the 150 KB cap, consider switching React for Preact (saves 30 to 40 KB, a bigger change) before raising the cap.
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
- **Patterns:** up to 16 (A to P) per synth or drum track, each 1 to 999 bars (`MAX_BARS`). A pattern grows to fit notes edited past its end (`growTo`, counting only the edited notes) and never shrinks by itself; LEN shortens it, keeping later notes hidden. REC in LOOP and MOVE wrap within the current length. A track's `notes` and `lengthBars` are always the *current* pattern; the other letters live in `patterns`. Resolution and sound stay per track.
- **Song:** saved in the project (`song`: clips, start marker, LOOP/SONG mode). Clips sit on whole bars, repeat by dragging their right edge, and don't overlap in a lane. LOOP plays each track's current pattern; SONG plays from the start marker to the end of the last clip, then stops. Playback goes through `notesInRange`.
- **Effects:** one shared delay and one shared reverb, with a send per track (starting at zero). Drive is per track. No per-track reverb (too expensive in the browser).
- **Mix:** volume, pan, EQ, master level and LIMIT are stored in the project and used by export. A channel is EQ (low shelf, movable mid, high shelf), fader, then pan, then the sends; the centre is exactly the track's level (`panGains` in `state/mix.ts`). The master runs through our own look-ahead limiter (`audio/limiterCore.ts`, ~1 ms delay, -0.3 dB ceiling, also when off, so switching doesn't jump); the master meter reads after it. Stems render each heard track alone with its own sends, without the limiter, so they add up to the mix.
- **Synth:** the tone source is pluggable (`SynthEngine`), so filter, envelopes, voices, mono and glide are one shared code path. Three engines: SUB, FM, SMP. Each engine keeps its whole sound (`otherSounds`, one per engine), so switching engines and back restores everything. Presets belong to an engine. The sampler's sample and setup (`SAMPLE_KEYS`) aren't part of presets. A synth track's samples (its sampler, also in stored sounds) count wherever samples are tracked (`trackSampleIds`).
- **Mono and slides:** last-note priority with legato glide; a slide note glides into the next note without restarting the envelopes; in a chord step, a mono track plays the highest note.
- **Drum kits:** rows with any sound (built-in synthesized drums or samples), mapped to General MIDI drum notes. A new hit cuts off the row's previous hit.
- **Samples:** the original file is stored and exported; audio is decoded only for samples in use; at most 2 minutes each; identical files are stored once.
- **Input:** at most one input track; monitoring off by default; the browser's echo cancellation, noise suppression and auto gain are off. Recorded takes are 16-bit WAV, shifted by the reported latency when IN TIME, and always followed by a KEEP / PUT ON KIT / DISCARD choice.
- **Export:** audio export renders offline with the same instruments, samples, effects and mix as playback, and turns the mix down if it would clip. Live input isn't included. Project zips hold `project.json` and the original samples; window layout and theme are not included.
- **Undo:** every project change goes through `projectStore.set`, which records it; never change the project another way. Steps are named by comparing the project before and after (`describeChange` in `state/history.ts`); a new field is recorded as EDIT until it gets a name there. Navigation (current pattern, keyboard track, LOOP / SONG, start marker) isn't a step but is restored with one. Things outside the project (window layout, theme, sample library) aren't undoable. Undo shows where it changed (sequencer track, bar and octave; Sound window track). Off while a take is recording.
- **Metronome and note recording:** the scheduler books clicks with the notes (`onBeat`); a count-in before bar 1 always clicks (input takes too), otherwise only with CLICK on (saved per browser, never exported). REC writes released notes through `projectStore.set` with one undo group per loop pass (`state/noteRecording.ts` places them; `placeNote` is shared with the live preview). LOOP mode only; not alongside an input take.
- **Editing:** the piano roll edits a synth track's current pattern through `state/noteEdit.ts`, whose operations keep note ids (so selections survive drags) and compute drags from the notes as they were when the drag began. A pitch never plays twice at once (overlaps are trimmed). Snapped edits keep notes on the grid. REC FREE (`recFree`, synth tracks) records to the tick. The clipboard is the app's own (`state/clipboard.ts`): notes paste at the times they were copied from; clips paste at the start marker. Placing clips over others replaces what's in the way; moving or Alt-dragging only goes into free room. Pattern names are `patternNames` on the track (12 characters).
- **LFO:** one per synth track, part of the sound (`SynthParams`: presets, per engine). DEPTH 0 means no LFO nodes at all. Without TRIG it's one wave per track lined up with tick 0 (`setGrid` from the scheduler on play and tempo changes, and at an export's start); with TRIG each voice gets its own. Waves play from a looped one-cycle buffer (`audio/lfo.ts`), so they can start at any phase.
- **Automation:** lanes live in `song.lanes` (track id or null for MASTER, a setting key, points in ticks with values in the knob's units), interpolated in the knob's scale (`laneValue`). They act only while SONG plays; playback never writes to the project. Audio goes through `Automator` (`audio/automation.ts`), booked with the notes by the scheduler (`onBook`) and in export chunks: knob-driven AudioParams are `Knobbed` (a lane takes them over), synth CUTOFF / RES / FM AMOUNT are track offsets voices listen to, DRIVE / LFO / delay TIME / reverb SIZE change per stretch, other synth knobs at note start (`noteSound`). Mute is a separate stage after the fader. A new automatable setting needs an entry in `state/automation.ts` and a target in the resolver. REC in SONG records knob moves (`AutoRecorder`, touch: a held knob plays over its lane via `Automator.hold`, then is written with `recordTouch`); knobs and faders join through `useAutoTouch`. The scheduler's `countInTo` keeps a count-in before the start marker silent.
- **MIDI learn and files:** learn links (CC and channel to a setting) are per browser (`px-midi-learn`), never in the project; a track setting's link follows the keyboard track, MASTER and effect links are fixed; hardware moves go through `setSetting` like a drag (undo, and REC in SONG via `AutoRecorder`). Every knob or fader that can have a lane can be learned. MIDI export is what plays; import only adds tracks (one long pattern and a clip each, channel 10 as a kit) and takes the file's tempo only into a project without notes.
- **License:** none for now (all rights reserved). Opening up later stays easy; closing after an open release would not be.

## Next milestones (planned 2026-12-03)

In this order, after comparing the app with FL Studio (2026-12-03): protect the work first, then speed up note entry, then quick sound wins, then the bigger editors, then the extras. Each gets its own interview before it's built; the questions listed are for that interview, not decided. Big or rarely used parts (piano roll, automation, MIDI files) load on demand.

24. **Other browsers.** Decided 2026-12-03:
   - **Firefox and Safari on desktop** (Chrome / Edge stay the main target). Phones and tablets stay "may work" (touch and small screens would be a milestone of their own).
   - **Testing:** Firefox here (headless: screenshots and audio measurements, as for Chrome); Safari by the user on a Mac, reporting back.
   - **No Web MIDI (Safari):** MIDI features are hidden, with one plain note in the MIDI window ("This browser has no MIDI: use Chrome, Edge or Firefox for a MIDI keyboard"); LEARN is hidden from knob menus. MIDI files still work.
   - Also: measure the latency in each browser and add the short "reducing latency" help note (see Performance and latency). Likely trouble spots: `cancelAndHoldAtTime` (missing in Firefox; envelopes, glides and automation use it), audio worklets, recording the live input, decoding sample formats, layout details.
   - *Built 2026-12-03 for Firefox, awaiting hands-on testing (Firefox and Safari by the user).* Tested here in Firefox 1572 (Playwright's, headless): every audio measurement used for milestones 19 to 23, live playback, automation, input takes, mouse editing, no console errors. Fixed: **Firefox has no `cancelAndHoldAtTime`**, which every note's release used, so no note played there; `audio/hold.ts` uses it where it exists and otherwise sets the value the envelope will have (`envelopeAt`, from each envelope's known shape; ramping to it if released mid-attack). **Firefox can't pause an offline render** (`suspend`), so its exports book automation up front: lanes on DRIVE, LFO DEPTH / RATE and reverb SIZE keep their song-start value there, and the progress bar jumps to the end. Found by comparing with Firefox, a **Chrome bug from milestone 19**: Chrome stops running a source nothing audible pulls, so a free-running LFO paused between notes and lost its place; it now keeps a silent path to the output. Also an app bug: a project change made between starting audio and the app listening for changes never reached the engine; it now syncs once when it starts listening. **Safari** (not testable here): MIDI is hidden where the browser has none (`hasWebMidi`): one note in the MIDI window, no LEARN in knob menus; MIDI files still work. The MIDI window says it's waiting while the browser asks for access (Firefox asks with its own dialog). **Settings shows AUDIO DELAY** (the browser's reported output delay) with how to lower it.

## Open questions

- **License.** None for now (see Binding decisions).
- **Browser support beyond Chromium.** Milestone 24.
