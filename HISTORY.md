# pixel-synth: history

The full write-ups of finished work, moved here from [DESIGN.md](DESIGN.md) on 2026-12-03 to keep that file short. Nothing here was shortened: look things up here for **why** something works the way it does. Decisions that still constrain new work are summarized in DESIGN.md (Binding decisions); if the two disagree, DESIGN.md wins.

## Non-goals (v1)

- A full DAW feature set (audio editing, automation lanes, plugin hosting).
- Hosting or distributing copyrighted samples. Users bring their own files.
- Cloud accounts, collaboration, or server-side storage.
- Audio-reactive visuals beyond level meters.
- Browsers other than Chromium (see Browser support).

## Feature scope (v1)

### Instrument
- One subtractive synth engine with a filter envelope, followed by an effects chain: delay, reverb, distortion. The same chain processes live audio input.
- On-screen keyboard for playing notes.
- USB MIDI keyboard input via the Web MIDI API.

### Live audio input
- Accept a live audio source (USB audio interface, line-in, or microphone) through the browser's media-device APIs.
- Route the input through the same effects chain as the synth.
- Monitor the signal in real time.

### Sequencer and tracks
- Multi-track project: synth tracks and drum tracks.
- Track count is flexible, with a cap of 16 tracks.
- Step sequencer on a fixed grid with selectable resolution: 8th notes, 16th notes, and triplets.
- Piano-roll editing is deferred to a later version. The timing model should not depend on the step grid, so a piano roll can be added later.

### Drum tracks
- Drum sounds can be built-in synth drums or user-imported samples.
- Users can import their own audio files (WAV, MP3, OGG) through a file picker or drag-and-drop.
- Imported samples are stored in IndexedDB so they persist between sessions. The UI shows how much storage is in use.
- The tool does not ship or host sample libraries.

### Metering
- Level meters per track and for the master output.
- Meters and all other controls use the blocky, pixel-art style.
- No other visuals in v1.

### Saving and sharing
- Export a project as a zip: a project JSON file plus a folder of any imported samples.
- Import a project from a zip. The zip format keeps file sizes manageable compared with embedding samples in JSON.

### Developer tools
- Computer-keyboard note input exists for testing only. It is not a user-facing feature in v1.


## Technical approach

- **Stack:** React, Vite, TypeScript.
- **Audio:** Web Audio API, with an AudioWorklet for audio processing off the main thread. Musical scheduling uses our own look-ahead scheduler (Tone.js was measured and rejected for size; see Milestone 3).
- **MIDI:** Web MIDI API. Requires a secure context (HTTPS), which the Cloudflare hosting provides.
- **Audio input:** Browser media-device APIs, routed into the Web Audio graph.
- **State:** Project state kept in one model that both the UI and the audio engine read from. The audio engine is the source of truth for playback timing.
- **Persistence:** IndexedDB for imported samples. The current project autosaves to localStorage (added 2026-12-02 as a stopgap before export exists; kept afterwards so a reload never loses work). Export files remain the way to save copies and share. UI preferences (window layout, palette, font) are kept in localStorage separately; they are not part of the project file.
- **Hosting:** Cloudflare (Workers with static assets; set up through the dashboard, which now defaults to Workers rather than Pages), built from the GitHub repo on every push to `main`, at **pixel-synth.sashasagebd.com** (decided 2026-12-02; a subdomain keeps the main domain free). Settings in README, Deploy.
- **Checks before deploy** (decided 2026-12-02): Cloudflare's build command is `npm run check` (lint, unit tests, build, size check), so a failing check blocks the deploy and the live site keeps the previous version. No separate CI (GitHub Actions) for now: one place to look, nothing extra to maintain; worth adding if the repo goes public or gets contributors. No automated browser tests in CI: audio and UI need hands-on checks, and headless-Chrome checks are run by hand during development.

## Browser support

- Chromium-based browsers (Chrome, Edge) are the first target, because Web MIDI is best supported there.
- Other browsers are not a v1 goal. Revisit before any broader release.

## Performance and latency

- Lightweight is a hard requirement. The priorities are that the site **loads fast and stays responsive**; bundle size is a means to that, not a goal in itself.
- **Size budget** (decided 2026-12-02): `npm run size` warns above 100 KB gzipped (JS + CSS) and fails above 150 KB. It counts the **first load** only (the entry and its static imports); files loaded on demand (MP3 encoder, alternative fonts) are reported separately. At 90 KB after Milestone 4, about 60 KB of it React. Size-saving work is deferred until it matters; options, in order of effort: load rarely used windows on demand (Settings, Tracks, Synth editor), raise the cap, or switch React for Preact (saves about 30 to 40 KB). **Warning raised to 125 KB** (2026-12-02, at 106 KB after Milestone 7.5): the extra 6 KB costs about 5 ms on broadband and assets are cached for a year, so trimming wasn't worth it; the warning should fire on real growth, not on the current state. The 150 KB hard cap stays.
- **Latency target:** the app adds no latency beyond the browser's low-latency mode (`latencyHint: 'interactive'`), and audio-thread processing stays well inside each buffer. Total latency is mostly set by the browser, OS and audio hardware, which the app cannot control.
- **Measured 2026-12-02** (Linux, Chrome, built-in audio, PipeWire): about 50.7 ms reported output latency by default, 42.7 ms with PipeWire's buffer forced to 128 samples. Chrome on Linux kept a 512-sample buffer regardless of the requested hint. Playing felt responsive at these numbers.
- Measure again on Windows and macOS before release.
- Before release, add a short "reducing latency" help note: use an audio interface; on Linux, lower PipeWire's quantum (`pw-metadata -n settings 0 clock.force-quantum 128`).
- Dev builds accept `?latency=<seconds>` to request a specific buffer size for experiments.
- Keep the audio thread free of UI work. Use an AudioWorklet for the processing path.
- Avoid heavy UI frameworks or component libraries where a few lines of code will do.


## Visual style

- Blocky, pixel-art look: hard edges, a limited color palette, and chunky controls.
- Pixel or bitmap-style fonts only, each used at a size that keeps its pixels crisp.
- Keep sprites, icons, and meters on a pixel grid so they stay crisp at any size.
- **User-selectable palette and font** (a v1 feature, in the Settings window). The app ships one default pair plus a set of alternatives. Palettes are CSS variables. Alternative fonts are lazy-loaded only when selected, so they cost nothing until used.
- All colors come from palette variables. Components never hard-code colors, so every palette, including the light one, works everywhere.
- **Defaults:** Sweetie 16 palette and Silkscreen font at 16px (chosen 2026-12-02; Silkscreen replaced Departure Mono the same day). One font for the whole UI, not separate title and text fonts. All 8 palettes and 8 fonts stay available in Settings, since unused fonts cost nothing until picked.

## Interface: windows and layout

The interface is a set of windows that the user arranges.

- **App shell.** Fills the browser window with no page scroll, like a desktop app. A fixed header on top; below it the dock on the left and the workspace on the right. Only the workspace grid scrolls (both directions), and it auto-scrolls while dragging near or past its edges. A dragged window keeps following the pointer anywhere outside the dock, held inside the workspace's edges.
- **Dock.** On the left, collapsible to a narrow strip of 3-letter tags. Two sections: *Open* lists every window type (drag one out, or click, to open it; greyed out with a reason when it can't be opened), and *Parked* holds windows dragged off the workspace (drag or click to restore).
- **Free placement, not overlapping.** Windows snap to an 8px grid, stay where they are dropped (gaps allowed), and never overlap. The window being dragged or resized always wins: windows it lands on are pushed down, cascading if needed. (Changed 2026-12-02 from "windows float up", which made it impossible to keep a window low on the screen.)
- **TIDY UP** (✅ tested hands-on 2026-12-03; decided 2026-12-02; was "Auto-arrange windows" in FUTURE_IDEAS.md): a button at the top of the dock (tag TDY when collapsed) that moves grid windows up once. Each window floats straight up, keeping its left/right position and its order, until it meets a window above or the top; gaps beside windows aren't filled, so the arrangement stays recognizable. Panels and parked windows don't change. A one-off action, not a mode: free placement stays the rule (an always-on gravity setting can be reconsidered later). Afterwards the button turns into UNDO for a few seconds; any other layout change cancels the undo. Disabled when nothing would move. After tidying, the workspace scrolls to the top. UNDO is dark text on yellow (`--px-shadow`, since `--px-bg` on yellow is too faint in the light palette).
- **Edge panels.** Left, right and bottom panels hold any number of windows (including none; an empty panel is hidden). While dragging, three targets (< > v) appear at the edges: drop on one to dock there, or drop into an open panel to insert between its windows. Side panels stack windows top to bottom, the bottom panel lays them side by side, sharing space in proportion to each window's usual size. The bottom panel spans the full width under the side panels. Panel thickness is set by dragging its inner edge. Dragging a window from a panel back to the grid restores its previous grid size. Panels stay visible while the grid scrolls.
- **Resizable.** Each window type declares a minimum size. Contents adapt to the size instead of stretching: the keyboard shows more octaves when wider, meters and step grids redraw at the new size.
- **Window types.**
  - *Track windows* (sequencer, synth editor, drum track) can be opened more than once. Each has a track picker in its title bar and shows the track's name and color.
  - *Global windows* (keyboard, settings, MIDI devices, master meter) open once.
- **Keyboard.** One keyboard window in v1. It and the MIDI keyboard play the selected track.
- **Limits.** At most 12 open windows, grid and panels together. Parked windows don't count.
- **Deleted tracks.** Windows showing a deleted track switch to another track, or close if no tracks are left.
- **Persistence.** The layout is saved to localStorage and restored on load. Saved windows that point at missing tracks are handled as above.
- **Performance.** Dragging and resizing are UI-only and never touch the audio thread. Animated windows (playheads, meters) share one `requestAnimationFrame` loop and draw to canvas.
- **No layout library.** Built in-house with pointer events and CSS grid. Target: under 5 KB gzipped.


## Milestones (v1 and after)


1. ✅ Synth playable from the on-screen keyboard, with a level meter.
2. ✅ USB MIDI input. Tested 2026-12-02 with a USB keyboard, except the sustain pedal (no pedal available; it is implemented and should be checked when one is).
   - `src/midi/` module: request Web MIDI access, list inputs, listen to all or one chosen input.
   - Note on/off with velocity to the synth. Treat note-on with velocity 0 as note-off.
   - Sustain pedal (CC 64).
   - Handle devices plugged in or removed while the app is open.
   - Device picker and an activity light in the header (moves into the MIDI devices window in 2.5).
   - Clear message when Web MIDI is unavailable or permission is denied.
   - Dev-only latency readout (`AudioContext.baseLatency` and `outputLatency`).
   - *Done when:* a USB MIDI keyboard plays the synth with velocity and sustain, survives unplug and replug, and the on-screen keyboard lights up the held keys.
2.5. ✅ Window system. Tested hands-on 2026-12-02.
   - Free-placement grid workspace, edge panels (left, right, bottom), and sidebar dock, with drag in and out, resize, and minimum sizes per window type.
   - Window model: `{ id, type, trackId?, x, y, w, h }`. Track windows can open more than once, global windows once. Cap of 12.
   - Layout saved to and restored from localStorage.
   - Existing UI moved into windows: Keyboard, Master meter, MIDI devices.
   - Settings window with the palette and font picker as a real feature: lazy-loaded fonts, choice saved.
   - *Done when:* a user can drag windows between dock and grid, resize them, reload and get the same layout, and change palette and font from Settings. Added size stays under 10 KB gzipped, not counting optional fonts.
3. ✅ Single-track step sequencer with selectable resolution, built as a track window. Tested hands-on 2026-12-02. Decided 2026-12-02:
   - **Steps** hold on/off, velocity (soft, normal, accent) and tie (a note can span several steps). Stored as tick-based notes (start, length, velocity), so the grid is only a view.
   - **Pitch entry:** a row per note, one octave visible with octave up/down; chords allowed. Drum tracks (Milestone 4) reuse the same grid with one row per drum sound.
   - **Pattern length:** 1 to 4 bars per track, shown one bar at a time with bar tabs. Each track loops at its own length.
   - **Resolution** per track: 8th, 16th, 8th-triplet, 16th-triplet.
   - **Transport** in the header: play/stop, tempo (BPM), position. Space toggles play/stop. Play also starts audio if needed.
   - **Scheduler:** our own look-ahead scheduler (timer in a small worker, notes booked ~100 ms ahead on the audio clock), with tempo changes during playback, swing support, and per-track loop lengths. Tone.js was measured and rejected: about 70 KB gzipped even for its scheduler alone (the app was 80 KB), and about 60 ms extra startup on a fast laptop, versus under 1 KB and about 6 ms for a prototype of our own.
   - *Done when:* a pattern with chords, ties and accents loops in time at any tempo, tempo changes while playing don't jump the beat, and the playhead follows along.
4. ✅ Multi-track project with synth and drum tracks, track cap of 16. Tested hands-on 2026-12-02. Decided 2026-12-02:
   - **Drum tracks are kits** with user-defined rows: add, remove, rename and reorder rows, any sound per row (built-in now, imported samples in Milestone 5), so several hats or snares are fine. A kit costs one track. Each row has its own volume and mute. Rows map to MIDI note numbers (General MIDI drum map by default), so the keyboard can play the kit.
   - **Built-in drum sounds** are synthesized (no samples shipped): kick, snare, clap, closed hat, open hat, tom, rim, cowbell.
   - **Tracks window:** a list of all tracks with color, name, type, mute, solo, volume, level meter. Add synth or drum tracks, rename, reorder by dragging, delete. Volume, mute and solo live on the track (a "channel strip" in the audio engine), so a future Mixer window is just another view of the same data.
   - **Each track has its own instrument and channel** (volume, mute, solo, meter) feeding the master bus. Each synth track gets its own synth; its sound is edited in the synth editor (Milestone 4.5).
   - **Track windows** (sequencer) have a track picker. Opening one from the dock shows the keyboard's track. If a track is deleted, its windows switch to another track, or close if none are left.
   - **Keyboard track:** double-click a track window's title bar to make that track the one the on-screen keyboard and MIDI keyboard play. Every window showing that track gets an inverted (light) tag, a color no track uses, and its row in the Tracks window is outlined. The Keyboard window's title shows the track it plays.
   - **Track colors:** each track gets the next of 8 palette-matched colors, changeable in the Tracks window. Shown as a stripe under track windows' title bars, on notes in the sequencer, and in the Tracks list.
   - *Done when:* a loop with at least two synth tracks and a drum kit plays together; mute, solo and volume work per track; the keyboard plays whichever track is selected; and a project with deleted and reordered tracks reloads correctly.
4.5. ✅ Synth editor and effects. Tested hands-on 2026-12-02; sends start at zero by choice (each track opts in). Decided 2026-12-02:
   - **Sound window** (track window, tag SND): for synth tracks, a knob panel with oscillator (wave, octave, detune), filter (cutoff, resonance, envelope amount), filter envelope (ADSR), amp envelope (ADSR), drive, and effect sends; for drum tracks, just the effect sends. Presets to start from. Sound settings are saved per track in the project.
   - **Knobs:** drag up/down to turn (Shift for fine), double-click to reset, arrow keys when focused; the value shows while dragging. Drawn as a blocky arc of lit segments.
   - **Effects are shared, with per-track sends:** one delay and one reverb on the master, and every track has a "how much" knob for each (later also the live input). Cost doesn't grow with track count. Distortion (drive) is per track, since it shapes the sound itself.
   - **Effects window** (global, tag FX): delay time (synced to tempo, in steps), feedback and tone; reverb length and tone.
   - *Done when:* two synth tracks can sound clearly different, presets load, and sends to delay and reverb work per track, including drums.
5. ✅ Sample import with IndexedDB storage. Tested hands-on 2026-12-02; sample rows stay one-shot by default. Decided 2026-12-02:
   - **Samples window** (global, tag SMP): the sample library. Import button and drop zone, a list with preview, name (rename), length, size, how many kit rows use it, delete; a storage bar showing space used.
   - **Drag and drop** onto the Samples window (adds to the library) or onto a kit row's name in a drum sequencer (imports and assigns to that row).
   - **Formats:** whatever the browser decodes (WAV, MP3, OGG at least). The original file is stored (smaller than decoded audio, and what export will include); audio is decoded only for samples that kits use.
   - **Length limit 2 minutes** per sample, to keep memory in check (decoded audio is about 23 MB per stereo minute). Longer files are refused with a clear message.
   - **Kit rows** pick a sample from the same sound menu as built-in drums. Sample rows get **tune** (plus or minus 12 semitones), **trim** and **reverse**.
   - **Trim** is set on a waveform of the sample with two draggable handles (added 2026-12-02 after testing: trimming long samples with knobs was blind). The picture flips when reversed, and the left handle is always where playback begins.
   - **One-shot or gate** per sample row (added 2026-12-02): one-shot (default) plays to the end of the trimmed region; gate stops when the note ends, and gated rows can be tied across steps. From a keyboard, a gated row plays while the key is held.
   - **A new hit cuts off the row's previous hit,** so samples longer than the loop don't pile up.
   - Deleting a sample that rows use asks for confirmation; those rows then show the sound as missing until another is picked.
   - The app asks the browser to keep its storage persistent, so samples aren't cleared to free space.
   - *Done when:* a user can import a few samples (file picker and drag and drop), build a kit from them with tune, trim and reverse, reload, and everything is still there.
6. ✅ Audio input routed through the effects chain. Tested hands-on 2026-12-02 with a laptop mic and speakers (works; quality limited by the laptop mic; hearing yourself on speakers is masked by your direct voice, headphones recommended). Decided 2026-12-02:
   - **Input track:** a third track kind (at most one), listed in the Tracks window with volume, mute, solo, meter and effect sends like any track. It has no sequencer and can't be the keyboard track.
   - **Its Sound window:** input device picker (saved per browser, not in the project, since devices differ between computers), input level, drive, mono/stereo (mono by default: a guitar on input 1 often arrives on the left channel only), and **MONITOR**.
   - **Monitoring is off by default** with a clear switch and a hint. The meter shows the input level either way, so you can see it working. Avoids howling and the doubled sound when an interface already monitors directly.
   - **Feedback:** a warning to use headphones with a mic (no automatic protection for now).
   - **Browser processing off:** echo cancellation, noise suppression and automatic gain are disabled, since they mangle instruments.
   - **Latency** (input to output) is shown in the window; about 40 ms on the Linux setup measured earlier, which is noticeable for tight playing.
   - *Done when:* a guitar or mic can be heard through the app with drive, delay and reverb while a loop plays, and the input level shows even with monitoring off.
7. ✅ Export and import of project zip files. Tested hands-on 2026-12-02; zips verified readable by standard tools (unzip, Python zipfile). Decided 2026-12-02:
   - **PROJECT menu in the header** (always visible) with the project name (rename), New project, Import .zip, Export .zip.
   - **Export asks each time** whether to include only the samples the project uses or the whole library, showing counts and sizes; skipped when there are no samples.
   - **Zip contents:** `project.json` (the project, plus sample names and file names) and `samples/` with the original audio files. Music only: window layout and theme stay per browser.
   - **Import and New replace the current project** (the browser keeps one, autosaved). A dialog confirms first and offers to export the current project before replacing.
   - **Samples on import** go into the library with the same checks as importing a file (real audio, up to 2 minutes). A sample identical to one already in the library is reused instead of stored twice.
   - **Zip handling is built in** (the browser's own compression streams; no library). Damaged or oversized zips are refused with a clear message.
   - *Done when:* a project with synth tracks, a kit using samples and an input track exports, then imports in a fresh browser profile and plays the same.
7.5. ✅ Audio export (WAV and MP3). Tested hands-on 2026-12-03. Decided 2026-12-02:
   - **PROJECT, Export audio...**: format (WAV, lossless; MP3, 192 kbps), repeats of the loop (1 to 16), and a tail (0 to 4 s) so reverb and echoes ring out. Shows length and estimated size, then progress.
   - **Offline render:** the project plays into an offline audio context, faster than real time and silently, using the same instruments, samples, effects and mix as playback. If the mix peaks above full scale, it's turned down to fit, and the user is told.
   - **Live input isn't included** (nothing is stored to render). Once input can be recorded into the project (see FUTURE_IDEAS.md), the recording renders like any sample. Real-time recording of a performance is a separate future idea.
   - **MP3 encoder:** LAME (`@breezystack/lamejs`, LGPL-3.0), loaded only when exporting MP3, so it never affects page load. Every MP3 encoder is LAME-based; LGPL allows use in any project as long as the encoder stays a separate, replaceable file (it does) and its license is included.
8. ✅ Polish, then a demo-ready deployment on Cloudflare. Tested hands-on 2026-12-03.
   - ✅ **Deployed** 2026-12-02 at https://pixel-synth.sashasagebd.com, building from GitHub on every push to `main`. The `workers.dev` address is switched off in `wrangler.jsonc` (verified 2026-12-02: it returns 404); each address keeps its own saved projects and samples, so one address avoids confusion. Per-branch preview addresses are off too (can be switched on there to test branches).
   - ✅ **Polish.** Tested hands-on 2026-12-03.
     - **ABOUT window** (tag ABT, in the dock): name, build (commit and date, set at build time), copyright, and credits grouped as fonts, palettes, MP3 export and code (React, MIT). Each license text (OFL 1.1, LGPL 3.0 with the GPL 3.0 it builds on, MIT) opens inside the window, fetched from `public/licenses/` only when asked for. The window's code is loaded on demand (about 1.5 KB).
     - **Link preview:** description and Open Graph / Twitter card tags in `index.html`, with `public/preview.png` (1200 by 630, 13 KB): a screenshot of the production build playing a short loop, with no dev-only readouts.
     - **Keyboard focus:** one hard 2px outline in `--px-fg` on whatever has keyboard focus (not on mouse clicks), the style the knobs already used. Not the accent color: pressed buttons are filled with it, so the outline would blend in.
     - **First visit, checked in a fresh browser profile** at 1440, 1280, 1024, 900 and 760 px wide: the header needed about 1200 px and overlapped below that. Now the title drops to the normal text size under 1200 px, and on narrower screens the header wraps onto a second row.
   - Decided 2026-12-02:
     - **Name stays pixel-synth.** **No license for now** (see Open questions).
     - **ABOUT window** (global, in the dock like Settings, loaded on demand): name, version, and credits with license texts: LAME (LGPL-3.0, with where to get its source, as the LGPL requires), the 8 fonts (SIL Open Font License, each with its copyright line), and the palettes' authors. No link to the app's own source while it's unlicensed.
     - **Link preview:** page title, a one-line description, and a pixel-art preview image (a screenshot of the app).
     - **First visit stays as is** (one empty synth track), with no demo project or first-run hint: returning visitors whose browser lost its data shouldn't land in a crowded demo. A pull-out tutorial is in FUTURE_IDEAS.md.
9. ✅ Record live input into a sample (after v1). Tested hands-on 2026-12-03 (takes line up with the beat; no NUDGE setting needed so far). Decided 2026-12-03:
   - **REC in the input track's Sound window,** next to MONITOR and the input meter, with a FREE / IN TIME switch and, for in time, a length of 1, 2 or 4 bars.
   - **What's recorded:** the input after level, mono/stereo and drive (what the input meter shows), without delay or reverb. Drive can't be added later (sample rows have no drive); delay and reverb come from the new track's own sends, so they aren't doubled and stay adjustable. Recorded whether MONITOR is on or off.
   - **FREE:** REC starts recording at once, STOP ends it; the transport is left alone (good for one-off sounds; press PLAY yourself to play along). Stops on its own at the 2-minute sample limit.
   - **IN TIME:** always a 1-bar count-in with a click, then exactly the chosen number of bars, then it stops by itself. From stopped, the transport starts with the count-in bar *before* bar 1 (no notes play during it) and recording starts on bar 1. While playing, the count-in is the next bar, then it waits if needed for a bar that lines up with the take's length (a 2-bar take starts on bar 1 or 3, a 4-bar take on bar 1), showing a countdown, so the take plays back where it was played. The click plays only during the count-in, and is never recorded. Tempo can't change while an in-time take is armed or recording.
   - **Lining up with the beat:** in-time takes are shifted by the delay through the app (output latency plus the input device's reported latency, as shown in the input window), since you play along with what you hear, which reaches the recording late.
   - **After each take, ask:** KEEP (library only), PUT ON KIT, or DISCARD. PUT ON KIT saves it to the library and adds a new drum track per take ("REC 1", "REC 2"...) with one row holding the take, a hit on step 1, and its length set to the take's bars, so it loops exactly; existing tracks never change. Uses one of the 16 tracks per take. (Asking every time may change once it's been used; see FUTURE_IDEAS.md.)
   - **Stored as WAV** (16-bit, the audio context's sample rate, mono or stereo as the input is set), so it's lossless, exact in length, and goes into project zips and audio export like any sample.
   - Details settled while building (2026-12-03): a recorder worklet captures exact frame ranges off the UI thread (`recorder.worklet.ts`; logic in `audio/recordPlan.ts`, `audio/takeRecorder.ts`). The click is a short square blip, higher on beat 1, booked on the audio clock. After an in-time take the loop keeps playing. A FREE take put on a kit loops at enough bars to fit it (up to 4) at the current tempo. The after-take dialog shows wherever you are (not inside the input window, so closing that window mid-take is fine), has LISTEN, and Esc or clicking outside means KEEP: a take is never lost by accident. Tempo is locked only for in-time takes. Stopping the loop cancels an in-time take with a message. `Dialog` moved to its own module (`src/ui/Dialog.tsx`).

### Milestones 10 to 13 (decided 2026-12-03)

Planned together after milestone 9; each got its own interview before it was built.

10. ✅ Slide / glide steps. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **MONO switch and GLIDE knob** on synth tracks (Sound window). In mono the track plays one note at a time on a single voice; GLIDE sets how long a slide takes (in ms; default about 60 ms, the classic acid feel).
   - **Slide steps** (mono tracks only): a slide mark on a note means it **glides from this note into the next one**, TB-303 style. The marked note holds until the next note starts, and the next note doesn't restart the envelopes, so the two flow as one sound with the pitch gliding. Also across the loop's end into its first note. A slide note with nothing after it plays normally. (The direction may change to "glide into this note" later.)
   - **Editing:** a SLIDE tool button in the sequencer toolbar (shown on mono synth tracks). While it's on, clicking a note toggles its slide; turned off, editing is as before. Slide notes show a small diagonal mark. With MONO off, slide marks are kept but ignored (shown dimmed).
   - **Mono rules,** as in most software synths: last note priority from the keyboard and MIDI (the newest key wins; releasing it returns to a key still held), with **legato glide**: pressing a key while still holding another glides to it without restarting the envelope; detached notes don't glide. In the sequencer, a step with several notes plays only the highest (they start together, so a fixed rule), with the others shown dimmed.
   - Works the same in audio export (same instruments and scheduling).
   - Details settled while building (2026-12-03): MONO and GLIDE sit in a VOICE section of the Sound window (the switch reads POLY / MONO; GLIDE dims in poly), GLIDE runs 5 ms to 1 s. They're part of the sound, so presets set them; a new **Acid Bass** preset is mono. A slide note's hold follows swing, so the glide never has a gap. The sequencer and the keyboard each have their own mono voice. A glide starts from the exact pitch at that moment, even mid-glide (pitch is tracked per voice; the browser's "hold current value" doesn't anchor oscillator pitch reliably). Logic in `audio/mono.ts`.
11. ✅ Mixer window. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Mixer window** (global, tag MIX): a vertical channel strip per track, in track order, plus a **MASTER** strip at the right end. Strips have a fixed width; a narrow window scrolls sideways instead of squeezing them. The input track gets a strip like any other.
   - **Each strip:** track color and name, **PAN** knob, **DLY** and **REV** send knobs (the same values as in the Sound window), **fader**, tall **meter**, **M** and **S**.
   - **PAN** is new: per track, saved in the project, centred by default (equal-power panning).
   - **Faders in dB,** top = 0 dB (the track as loud as it is, no boost), marked down to -inf. The same stored volume as today, shown differently, so projects don't change. Drag (Shift for fine), double-click to reset, arrow keys when focused, like knobs.
   - **MASTER strip:** a master fader and meter, replacing the fixed 80% master level; saved in the project and used by audio export too.
   - **The Tracks window keeps its volume bar and meter:** it manages tracks, the mixer mixes; both show the same values.
   - Details settled while building (2026-12-03): faders spread decibels evenly from 0 dB at the top to -60 dB near the bottom (below that is silence), with marks at 0, -6, -12, -24 and -48; arrow keys move 1 dB (Shift: 0.1 dB). Each strip has a **CLIP** light that latches on a peak at full scale until clicked (the synth alone rarely gets there; loud samples can). Pan sits after the fader and before the sends, so echoes come from where the track is panned. **Pan law (fixed 2026-12-03, during Milestone 12):** the browser's own panner turned every mono track down 3 dB at the centre, which made the whole app quieter after the mixer arrived. Now the centre is exactly the track's level, as before panning existed; mono tracks pan with constant power (a hard-panned side is +3 dB), and stereo samples stay stereo (panning works as balance). `panGains` in `state/mix.ts`. Only the fader area stretches with the window. The window loads on demand. New building block: `Fader` (`src/ui/Fader.tsx`); maths in `state/mix.ts`.
12. ✅ FM synth engine. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Two operators on the browser's built-in nodes:** a sine carrier whose pitch is wobbled by a modulator. FM knobs: **RATIO** (modulator speed relative to the carrier, in steps of 0.5), **FINE** (off-ratio detuning, for bells and metal), **AMOUNT** (how hard it wobbles; brighter when higher) with its own **A D S R** envelope, **VEL** (how much playing harder raises AMOUNT, like a real electric piano), and the modulator **WAVE** (sine, triangle, square, saw) in place of operator feedback for grit. True feedback and more operators are in FUTURE_IDEAS.md.
   - **ENGINE switch (SUB / FM)** at the top of a synth track's Sound window. The knob sections change with it and the preset menu lists that engine's presets. Settings are kept per engine, so switching back restores them. No new track kind.
   - **Shared with the subtractive engine:** OCT, the lowpass FILTER and its envelope, the AMP envelope, VOICE (MONO, GLIDE and slide steps) and DRIVE.
   - **Presets** for FM (electric piano, bell, FM bass, pluck, metallic hit and similar).
   - Older projects keep playing the subtractive engine (the default), so no format version bump is needed: new fields get defaults when loaded.
   - Details settled while building (2026-12-03): **each engine keeps its whole sound** (filter and envelopes included): a synth track stores the other engine's last sound, and switching swaps them, so switching back restores everything (an FM preset can't change the SUB sound). The first switch to FM starts from **FM Init** (open filter). RATIO 0.5 to 16 in steps of 0.5, FINE +-0.5, AMOUNT 0 to 10 (the modulation index; the depth follows the modulator's frequency, so brightness is even across the keyboard and through glides). FM presets: FM Init, E.Piano, Bell, FM Bass (mono), FM Pluck, Metal Hit. In FM the wave buttons (labelled MOD) set the modulator's wave; the carrier is a sine. **Mono fix (2026-12-03):** a legato glide (keys pressed together or overlapping, or a slide during a slow attack) used to freeze the envelopes where they were, so such notes came out silent or very quiet; now a glide only undoes the release booked for the previous note and the attack and decay carry on. The synth's tone source is pluggable, so filter, envelopes, voices, mono and glide are one shared code path; the subtractive engine renders identically to before (checked against a render made before the change).
13. ✅ Song timeline. Tested hands-on 2026-12-03 (13a and 13b). Decided 2026-12-03 (built in two steps, 13a then 13b):
   - ✅ **13a, patterns** (tested hands-on 2026-12-03): each synth and drum track gets up to **16 patterns (A to P)**. A pattern holds its own **notes and length** (1 to 4 bars); step resolution and the sound stay per track. The sequencer gets a pattern picker and **DUPLICATE** (copies the current pattern into the next empty letter, the usual way to make B from A). The pattern shown in the sequencer is the one LOOP mode plays. Existing projects: their one pattern becomes pattern A. Settled while building: a track's `notes` and `lengthBars` stay the *current* pattern (so everything that plays or edits notes is unchanged) and the other letters are stored in `patterns`; older files simply have no other patterns, so **no format version bump** was needed. A letter never used starts empty, as long as the pattern you came from. Switching patterns while playing takes effect immediately. Removing a kit row removes its notes from every pattern.
   - ✅ **13b, the Song window and SONG mode** (tested hands-on 2026-12-03): a global **Song** window with a bar ruler and a lane per track (the input track has none). **Pattern clips** are placed on a lane at whole bars; a clip starts as one pass of its pattern, and dragging its right edge makes it **repeat** (marks show each pass) or cuts it short. Clips in a lane don't overlap.
   - **LOOP / SONG switch** next to PLAY. LOOP is today's behavior (each track loops its current pattern). SONG plays the arrangement from a **start marker** (set on the ruler) to the end of the last clip, then **stops**.
   - **Audio export** in SONG mode renders the whole song once, plus the tail; in LOOP mode it works as now.
   - **Long audio clips** (a whole guitar or vocal part on the timeline) are a later milestone of their own.
   - Defaults chosen (2026-12-03): click an empty spot in a lane to place that track's current pattern; drag a clip to move it (snapped to bars, same lane); drag its right edge to repeat or shorten; select a clip and press Delete (or right-click) to remove it; a selected clip's pattern can be changed from the Song window's toolbar. Zoom buttons for the bar width; the window scrolls sideways and follows the playhead. Mono slides wrap within a clip's repeats; at a clip's end the note plays normally.
   - Settled while building 13b (2026-12-03): notes running past a clip's end are cut there, and a clip's first pass never glides in from the clip before. The song, start marker and LOOP/SONG mode are saved in the project (`song`); older projects get an empty song in LOOP mode. Deleting a track deletes its clips. SONG stops by itself when the end passes and lets what's playing ring out. The sequencer's playhead follows the clip playing on its track in SONG mode (hidden when that clip uses another pattern). Placing a clip makes it one pass long, shortened if the next clip is nearer; dragging onto another clip stops just before it. The Song toolbar keeps one fixed height (the selected clip's pattern letters replace the hint), so the timeline never jumps. Bar numbers label every 1, 2 or 4 bars depending on zoom; the start marker is an accent line on the ruler. Pure logic in `state/song.ts`; playback in `notesInRange`.

### Milestones 14 to 23 (planned 2026-12-03)

Planned together after comparing the app with FL Studio; each gets its own interview before it's built.

14. ✅ Undo / redo. Tested hands-on 2026-12-03. Decided 2026-12-03:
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

15. ✅ Metronome and note recording. Tested hands-on 2026-12-03 (works well; details to tune later, see FUTURE_IDEAS.md). Decided 2026-12-03:
   - **CLICK switch** next to PLAY: when on, it clicks on every beat (higher on beat 1, the milestone 9 count-in sound) whenever the transport plays, recording or not. Saved per browser, not in the project; never in exports. The count-in always clicks.
   - **REC button** next to PLAY records what's played on the on-screen or MIDI keyboard into the **keyboard track's current pattern**. From stopped: a 1-bar count-in with clicks, then it plays and records from bar 1. While playing: records at once. Press REC again (or STOP) to end.
   - **Adds to the pattern** (overdub): the loop keeps going and each pass adds what was played; nothing already there is removed. A note on the same pitch and step as an existing one replaces it, so notes never double up. Starting over is CLEAR (milestone 18) or an empty letter.
   - **Each loop pass is one undo step,** so Ctrl+Z removes just the last pass.
   - **LOOP mode only:** REC is greyed out in SONG mode, with a hint.
   - **Timing:** starts snap to the nearest step of the track's resolution (a note played just before the loop starts lands on step 1); lengths round to whole steps, at least one; timing is corrected for the audio delay, as for input takes. Notes still held at the loop's end are cut there. Velocity is kept as played (the step grid shows the nearest of soft, normal, accent). The sustain pedal extends notes.
   - **Track kinds:** drum kits record by note number into their rows (keys with no row are ignored); mono tracks record notes as played, without automatic slides.
   - REC and input-track recording can't run at the same time.
   - Settled while building (2026-12-03): a note is written when it's released (or when the sustain pedal lets go); **while held it shows live** in the sequencer as an outlined block in the track's color where it will land, growing until it's released (added 2026-12-03 after first testing; drawn per frame, nothing stored until release, so a held note is never also triggered by the loop). Swing is taken out before snapping, so a swung offbeat lands on its own step. A note that would run into a later note of the same pitch stops just before it, so nothing already there is removed. Notes go to the track that was the keyboard track when they were pressed. The scheduler books the clicks with the notes (`onBeat`), so they're as tight as the music; a count-in before bar 1 always clicks, also for input takes (which no longer book their own clicks there, so they're never doubled). Undo stays available while recording (to drop the last pass). The REC button shows a red dot, and turns red while recording. Logic in `state/noteRecording.ts` (pure) and `audio/noteRecorder.ts`; the click in `audio/click.ts`. First load 120.2 KB.

16. ✅ Mix polish: limiter, EQ, stem export. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Master limiter** with a **LIMIT** switch on the MASTER strip, on for every project (older ones too: it only touches peaks that would go over the top, so a mix that never clipped sounds the same). A light shows when it's working, like the CLIP lights. Used in playback and audio export.
   - **Our own limiter** (a small AudioWorklet looking about 1 ms ahead, ceiling -0.3 dB), not the browser's compressor, which adds about 6 ms of delay to everything.
   - **Per-track EQ** on every track (input too), before the fader and the sends: **LOW** (shelf, ~120 Hz), **MID** with **MID FREQ** (a band you can move, 200 Hz to 8 kHz), **HIGH** (shelf, ~8 kHz); +-12 dB, flat by default. Knobs in **both the Sound window and the Mixer strips** (the same values, like the sends); the mixer's minimum height grows.
   - **Stem export:** a STEMS choice in Export audio gives a zip with one WAV per heard track (mute and solo apply), named by track. **Each stem includes its own delay and reverb** (from its sends), so the stems add up to the mix. Stems skip the master limiter (so they sum correctly elsewhere); if any would clip, all are turned down together, keeping the balance.
   - Settled while building (2026-12-03): the limiter holds the largest overshoot over its 1 ms look-ahead, releases over about 80 ms, and smooths the turn-down over the look-ahead, so peaks never pass the ceiling and nothing clicks; switched off it still delays by the same 1 ms, so switching doesn't jump. The master meter now reads after the limiter (what reaches the speakers). LIMIT is pressed when on and lights yellow while it's turning the mix down. Measured: a mix overloaded to 1.36 comes out at exactly the 0.966 ceiling live and in export; quiet mixes pass unchanged. EQ shelves give their full boost beyond their corners (half of it at the corner, e.g. +7 dB at 110 Hz for LOW +12); the mid band its full boost at MID FREQ. Stems add up to the mix exactly (to 3e-8; synthesized hats differ by their random noise). Stems are named "01 Synth 1.wav"...; the zip "<project> stems.zip". Mixer strips show EQ as HIGH LOW / MID FREQ above PAN; the Mixer opens taller (74 cells) and its minimum is 48; a new Mixer opens just wide enough for its strips (up to its usual width, then it scrolls sideways; added after first testing, `openSize` in `windows/store.ts`). In the Sound window, EQ sits before SENDS. Limiter logic in `audio/limiterCore.ts` (tested), worklet `limiter.worklet.ts`; EQ in `Channel` (`audio/tracks.ts`). First load 121.6 KB.

17. ✅ Piano roll. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Its own track window,** PIANO ROLL (tag PNO), for **synth tracks only** (kits keep the step grid, which already has a row per sound). Loaded on demand. It edits the track's current pattern, the same notes as the sequencer, so both can be open side by side and every edit is undoable.
   - **View:** the full pitch range scrolls vertically (starting on the pattern's notes, or C3), piano keys down the left (click to hear one), every bar of the pattern shown at once, zoom buttons for the width. A **velocity lane** along the bottom (a bar per note, drag to change). Slide marks on mono tracks, toggled as in the sequencer.
   - **SNAP:** STEP (the track's step size, default), BEAT, or OFF (free timing).
   - **No tools** (FL style): click empty space to draw a note (the length of the last one drawn or resized), drag a note to move it, drag its right edge to resize, right-click to delete, Shift-drag on empty space to select several (then drag, or delete them together). A hint line shows the gestures.
   - **Recording with free timing** (decided after comparing: DAWs record free and quantize afterwards; grooveboxes such as Elektron, Roland MC and Novation Circuit have a record-quantize setting, and this app is closer to a groovebox): a per-track **REC: SNAP / FREE** switch in the piano roll's toolbar, saved with the track (synth tracks; kits always snap). FREE records starts and lengths as played (still corrected for latency, cut at the loop end).
   - **The step grid shows notes that aren't on a step** in the step they start in, with a small mark; editing them there works as now.
   - Settled while building (2026-12-03): the toolbar has LEN 1-4 (the pattern's length, as in the sequencer; added after first testing, since a new pattern is 1 bar and the piano roll looked limited to one); rows are 16 px (one line of the UI font), so C notes are labelled on the keys; zoom runs 6 to 32 px per 16th (default 16). The bar ruler, keys and velocity lane stay in view while the grid scrolls. A new piano roll opens on the keyboard track, or on the first synth track if that's a kit; kits picked in its title bar get a hint. Clicking a note also sets the length of the next one drawn (FL style); Delete removes the selection, Escape clears it, Ctrl+A selects all. In the velocity lane, dragging a bar changes the selected notes at that spot (all of them if none is selected, e.g. a chord). Moves are worked out from where the notes were when the drag began, so a note dragged across another only trims it where it ends up. Free recording keeps starts and lengths to the tick (at least a 64th; a note a hair before bar 1 lands on it). Held notes show live in the piano roll too. Undo of note edits also brings an open piano roll to that track and scrolls to the note. **Fixed while testing:** an update that changes nothing (a snapped drag that hasn't reached the next step) used to replace the project with an identical copy and split one drag into two undo steps; such updates are now ignored. Pure editing logic in `state/noteEdit.ts`; the window in `ui/PianoRoll.tsx` (loaded on demand, about 5 KB). First load 122.0 KB.
18. ✅ Editing tools. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Clipboard:** the app's own (not the system clipboard), kept until a reload; notes copy between patterns and between synth tracks.
   - **Piano roll** (on the selection): Ctrl+C, Ctrl+X, Ctrl+V; **Ctrl+V pastes at the times the notes were copied from**, selected, so a part copied to another pattern or track lines up exactly. **Ctrl+D** duplicates the selection right after itself. Arrow keys move it: left/right by the SNAP size, up/down a semitone, Shift+up/down an octave. The hint line lists the keys.
   - **Step grid:** no selection; its toolbar gets **whole-pattern buttons**: shift a step left / right (kits too, e.g. moving a groove), and on synth tracks transpose a semitone / an octave.
   - **CLEAR** in the sequencer and the piano roll empties the current pattern (no confirm; Ctrl+Z brings it back).
   - **Pattern names:** double-click a letter in the sequencer's pattern picker to name it (up to 12 characters); names show on Song clips and in the letter's tooltip.
   - **Song window:** Shift-click adds clips to the selection, Shift-drag on empty lanes selects with a box; dragging a selected clip moves them all; Delete removes them. **Alt-drag** copies. **Ctrl+D** duplicates the selected clips right after themselves; **Ctrl+C then Ctrl+V** pastes at the start marker.
   - **+BAR / -BAR** in the Song toolbar act at the start marker: insert an empty bar there (everything after moves right), or remove that bar (clips across it get a bar shorter).
   - Settled while building (2026-12-03): MOVE wraps notes around the pattern's end (a groove nudged later keeps its last hit, now on step 1). Ctrl+D moves the copy by the selection's length rounded up to the snap (notes) or by its length in bars (clips). Pasting or duplicating over clips replaces what's in the way (a clip running into the new one is cut short there, one starting inside it is removed); Alt-drag copies only into free room. A clip across the marker on +BAR is split, its second part continuing a bar later (a multi-bar pattern restarts there). A group of clips dragged into another clip stops as near as it fits, or jumps to free room further on, as a single clip does. A snapped group of notes that can't move a whole step stays put, so notes never leave the grid. The pattern's name shows after DUP (click it, or double-click a letter, to edit) and on Song clips wide enough for it. Undo names: CLEAR, SHIFT, TRANSPOSE (with the track), INSERT BAR, DELETE BAR, PASTE CLIPS, DUPLICATE CLIPS; explicit names keep the jump to where the change was. Logic in `state/noteEdit.ts`, `state/song.ts`, `state/clipboard.ts`. First load 124.2 KB (the warning is at 125 KB; next time it grows, load more windows on demand, as planned).
19. ✅ LFO. Tested hands-on 2026-12-03 (deeper audio testing of several milestones planned later). Decided 2026-12-03:
   - **One LFO per synth track,** in an LFO section of the Sound window (kits have no pitch or filter to move). A second LFO is in FUTURE_IDEAS.md.
   - **WAVE** SIN / TRI / SQR / SAW; **DEPTH** (0 by default, so existing sounds don't change); **RATE** with a **SYNC** switch (on by default): synced 1/16, 1/8, 1/4, 1/2, 1 bar, 2 bars, 4 bars and triplets; off, 0.05 to 20 Hz.
   - **Target picker:** PITCH / CUTOFF / VOLUME / PAN, and FM (the FM amount, on the FM engine), with one DEPTH whose meaning fits the target (cents, octaves, %, pan width).
   - **TRIG switch:** off, one LFO for the whole track runs continuously and, when synced, lines up with the bars (all notes move together: tremolo, autopan, a sweep over a bar); on, each note starts its own LFO from the beginning (every note wobbles the same; chord notes move separately).
   - Part of the sound: saved with presets, kept per engine (SUB / FM) like the rest of the sound. A random (sample-and-hold) wave and a fade-in delay for vibrato are in FUTURE_IDEAS.md.
   - Settled while building (2026-12-03): target buttons read PITCH / CUT / VOL / PAN / FM (FM only on the FM engine); DEPTH reads in cents for pitch (squared, so small vibratos get most of the knob, up to an octave), octaves for cutoff (up to 4), % for volume (how far it dips) and pan (width), and FM amount (up to 5); synced RATE defaults to 1/8, free RATE to 4 Hz; SIN and TRI start at zero going up, SQR starts high, SAW falls (an accent at each cycle's start). The LFO plays one cycle from a looped buffer so it can start at any phase: without TRIG it lines up with tick 0 (`setGrid`, from the scheduler on play and tempo changes; the start of an export), and DEPTH changes reach notes already sounding. Logic in `audio/lfo.ts` (tests in `tests/lfo.test.ts`). The Sound window now loads on demand to stay under the size budget.
20. ✅ 20a, automation lanes. Tested hands-on 2026-12-03. Decided 2026-12-03 (20a now; 20b, recording knob moves while playing, after 20a has been tried):
   - **On the song timeline only** (not per pattern): it covers what the LFO can't, one-off and long changes across the arrangement (builds, fades, transitions longer than a 4-bar pattern). Plays in SONG mode and in SONG exports; LOOP mode ignores it. Per-pattern automation is in FUTURE_IDEAS.md.
   - **Lanes under each track, foldable:** a toggle on a track's row in the Song window unfolds its lanes below its clips; **+** adds a lane with a parameter picker. A **MASTER** row at the bottom holds lanes for the shared effects and the master.
   - **Parameters:** every knob in the Sound window (sound, LFO, EQ), volume, pan and sends per track; delay and reverb settings and the master level on MASTER. Switches (wave, MONO, SYNC, ...) aren't automatable.
   - **Points with ramps:** click to add a point, drag to move, right-click to delete; straight ramps between points.
   - **The lane rules only while SONG plays:** the knob then shows the moving value and is marked as automated. Stopped or in LOOP mode, the knob's own setting is used, and turning it changes that setting. Playback never changes the project (no undo steps from playing).
   - Defaults picked (2026-12-03): before the first point and after the last, the lane holds that point's value; a lane without points does nothing. Points snap to beats (Shift for free). +BAR / -BAR shift points with the bars; moving or copying clips doesn't move automation. Stepped knobs (OCT, LFO RATE when synced, delay TIME) jump between values. An engine's own knobs only act while that engine is on. Lane edits are named undo steps. Automated synth knobs must also move notes already sounding (a cutoff sweep on a held pad), not just notes started later; tempo changes stay out (they complicate the scheduler and ruler).
   - Settled while building (2026-12-03): **A** on a track's name in the Song window (and on the new MASTER row) folds its lanes open; rows with lanes start open. **+ LANE** picks from MIX / EQ / SOUND (only the current engine's settings); X deletes a lane. A lane's line is flat before its first point and after its last; dragging shows the value in the lane's name. Automated knobs and faders get an orange (`--px-accent-2`) label or cap and follow the lane while SONG plays. How each setting moves (`audio/automation.ts`): mix, EQ, effect levels and tones, and the master are AudioParam ramps booked with the notes; a synth's CUTOFF, RES and FM AMOUNT are track offsets every sounding voice listens to (held notes follow); DRIVE, LFO DEPTH / RATE, delay TIME and reverb SIZE change once per booked stretch (SIZE only in steps of 5% or more, since a new room cuts the old tail); the other synth knobs are read when each note starts (`noteSound`). Mute is now its own stage after the fader, so a volume lane never unmutes a track. When the song plays to its end, lanes keep holding for 5 s (so a fade-out isn't undone under the tail), then hand back to the knobs; STOP hands back at once. Exports book automation in 0.25 s chunks, as playback does. The live input has no lanes (it has no Song row). The Song window's name column is 128 px. Effects, Samples and Tracks now load on demand (first load 124.7 KB). Logic in `state/automation.ts` (tests in `tests/automation.test.ts`).
20b. ✅ Recording knob moves into lanes. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **REC in SONG mode records knob moves** (in LOOP it still records notes): one button, and the LOOP / SONG switch says what gets recorded. Turning any knob or fader that can have a lane writes into its lane, creating the lane if there isn't one.
   - **Touch:** it writes only while you hold the knob; when you let go, the lane carries on as it was.
   - Defaults picked (2026-12-03): REC while stopped starts SONG from the start marker after a 1-bar count-in (as in LOOP); while SONG plays it arms at once; REC again or STOP ends. While you hold a knob you hear it, not the lane. The held stretch replaces the lane's points there; on release the lane ramps back to its old line over a 16th. A lane created by recording gets a point with the knob's earlier value where the touch began, so the song before it is unchanged. Recorded moves are thinned to the fewest points that stay within about 1% of the knob's travel, and aren't snapped to beats. Each touch is one undo step. Pointer drags only (not arrow keys); hardware knobs join once MIDI knob learn (21) exists.
   - Settled while building (2026-12-03): `AutoRecorder` (`audio/autoRecorder.ts`) mirrors the note recorder; knobs and faders hand a grab to it (`useAutoTouch`) instead of changing their own setting. While held, `Automator.hold` plays the hand's value over the lane (note-start synth settings through `soundAt`). Touches are stored at the ticks they were heard (output latency taken off). A knob that rests more than 6 ticks keeps its value until it moves again. Undo names it REC plus the setting. Arming REC also gives every synth track its CUTOFF / RES / FM AMOUNT offsets, so notes starting after that follow a grabbed knob; notes already sounding when REC is pressed mid-song don't. The count-in before a start marker past bar 1 is now silent (the scheduler's `countInTo`), with clicks. The project menu's export and import code now loads on demand (`io/projectBasics.ts` keeps the light parts); first load 124.1 KB.
   - **Fixed while testing:** a lane created by recording stayed hidden under its folded row; rows now unfold when they get a new lane.
21. ✅ Long patterns. Tested hands-on 2026-12-03. Decided 2026-12-03 (asked for in the milestone 21 interview: "a piano roll that's endless, like FL Studio"):
   - **A pattern grows with its notes:** a note drawn, pasted, moved or recorded past the end lengthens the pattern to the bar the note ends in; removing notes never shrinks it. **LEN** becomes a number with - / + to add empty bars or shorten. Up to 999 bars (the song's own limit; `MAX_BARS` goes away as a 4-bar cap).
   - **Step sequencer:** still one bar on screen; its BAR tabs show a page of 8 bars with ◀ ▶ to move between pages, and follow the playhead while playing. Other views (scrolling, an overview) are in FUTURE_IDEAS.md for a possible rework.
   - **Piano roll:** shows the whole pattern plus empty bars after it to draw into, and scrolls.
   - Settled while building (2026-12-03): growth counts only the notes just edited (`growTo` in `state/noteEdit.ts`), so notes hidden by shortening LEN don't bring the length back; drawing, moving, resizing, pasting and Ctrl+D can all go past the end. LEN is `- n +` (Shift: 4 bars) in the sequencer and the piano roll (`ui/LengthControl.tsx`). The piano roll shows 4 empty bars after the pattern, shaded, to draw into. The step grid's BAR tabs come 8 at a time with ◀ ▶; while playing, the playing bar's tab is marked, or the arrow towards its page (the grid doesn't jump pages by itself, so editing isn't interrupted). Unchanged: REC in LOOP records within the pattern's length (wraps, doesn't grow); MOVE wraps around the pattern's end; IN TIME takes stay 1, 2 or 4 bars; a free take on a kit can now be as long as it needs; a new Song clip is one pass of the pattern; LOOP export is the longest track times the loops.
22. ✅ MIDI: knob learn and MIDI files. Tested hands-on 2026-12-03. Decided 2026-12-03:
   - **Knob learn:** right-click a knob, LEARN, turn a hardware knob or fader (MIDI CC); FORGET removes it. Saved per browser (they belong to the hardware). **A learned track knob follows the keyboard track:** learned on CUTOFF, it controls CUTOFF of whichever track the keyboard plays, so 8 hardware knobs serve every track and links work in every project; MASTER and effect knobs stay fixed. Hardware moves act like mouse drags: undoable, and recorded into lanes by REC in SONG (20b).
   - **MIDI files:** export the song (SONG) or the current patterns (LOOP) as .mid, one MIDI track per track. Import adds **new tracks** to the project (synth tracks; channel 10 becomes a kit, rows matched to General MIDI drums), up to the 16-track limit; Ctrl+Z removes the import. Each imported part becomes **one long pattern** (milestone 21) placed as a clip.
   - Settled while building (2026-12-03): **learn** is on every knob and fader that can have an automation lane (Sound, Mixer, Effects, master); the right-click menu shows the link ("CC 21, CHANNEL 1", "KEYBOARD TRACK") with LEARN and FORGET, and LEARN is greyed out until audio has started and MIDI is allowed. While learning the knob reads TURN; clicking it cancels. A control or a setting has one link (learning replaces both ways). A hardware knob jumps to its position (no pick-up). Its turns merge into one undo step; under REC in SONG they're a touch that ends 0.3 s after the knob rests. A synth knob linked while the keyboard plays a kit does nothing. MIDI input now passes on all controllers below 120 (the mod wheel can be learned too). Links in localStorage `px-midi-learn` (`midi/midiLearn.ts`); applied in `app/midiKnobs.ts` through `setSetting` (`state/automation.ts`). **MIDI files** (Project menu: Import MIDI..., Export MIDI): export is what plays, swing included, muted tracks left out, synth tracks on channels 1-16 (skipping 10), kits on 10; import reads formats 0 to 2 at any PPQ (not SMPTE timing), splits a track with several channels into one part per channel, gives a kit one row per drum used (the 16 most used), and takes the file's tempo only if the project has no notes yet. Notes after bar 999 and parts past the 16-track limit are left out, with a message. Reader, writer and import in `io/midiFile.ts` and `state/midiSong.ts` (loaded on demand). The after-take dialog and the learn menu now load on demand too (first load 124.9 KB, right at the warning).

## Definition of done (v1)

✅ **Met 2026-12-03:** all milestones built and tested hands-on, live at https://pixel-synth.sashasagebd.com.

A user can build a loop with synth and drum tracks on the sequencer, export it, and import it again. MIDI and audio input are part of the v1 scope, so they should also work by the end.

## Open questions resolved during v1

- ~~**Synth depth.**~~ Resolved 2026-12-02: subtractive synth with a filter envelope, plus an effects chain (delay, reverb, distortion) shared with live audio input. FM engine moved to [FUTURE_IDEAS.md](FUTURE_IDEAS.md).
- ~~**Scope tension.**~~ Resolved 2026-12-02: MIDI input, live audio input, sample import with IndexedDB, and zip export/import are all must-haves for v1.
- ~~**Latency target.**~~ Resolved 2026-12-02: see Performance and latency.
- ~~**Project name.**~~ Resolved 2026-12-02: **pixel-synth** (already the domain, repo and package).
- ~~**Default palette and font.**~~ Resolved 2026-12-02: Sweetie 16 and Silkscreen, with all alternatives kept in Settings.
- ~~**Bundle-size budget.**~~ Resolved 2026-12-02: warn above 100 KB (raised to 125 KB the same day), fail above 150 KB; see Performance and latency.
