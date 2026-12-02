# Music Tool — Design (working title)

Status: draft from initial interview. Open questions are listed at the end.

## Summary

A browser-based music tool that sits between a live performance instrument and a compact multi-track sequencer. Built with React, Vite, and TypeScript, using the Web Audio API (via Tone.js where it helps). Hosted as a static site on Cloudflare Pages.

## Guiding principles

- **Lightweight first.** Keeping the tool light is the top priority. Every feature should justify its cost in bundle size, memory, and CPU use. Prefer small dependencies, lazy-load anything large, and keep the audio thread free of UI work.
- **Blocky, pixel-art visual style.** The interface uses a chunky, pixel-style look: hard edges, a limited palette, and blocky controls and meters. Keep it consistent across all screens. Avoid smooth gradients and soft shadows.

## Goals

- Play a synth live, from the on-screen keyboard or a USB MIDI keyboard.
- Route a live audio input (guitar, mic) through the same effects chain.
- Build multi-track loops: synth tracks and drum tracks.
- Let users import their own sound samples for drum tracks.
- Save and share work as exported files.
- Run smoothly in the browser by keeping the scope compact.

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
- **Audio:** Web Audio API, with an AudioWorklet for audio processing off the main thread. Tone.js for musical scheduling and built-in instruments, where it saves time.
- **MIDI:** Web MIDI API. Requires a secure context (HTTPS), which Cloudflare Pages provides.
- **Audio input:** Browser media-device APIs, routed into the Web Audio graph.
- **State:** Project state kept in one model that both the UI and the audio engine read from. The audio engine is the source of truth for playback timing.
- **Persistence:** IndexedDB for imported samples. Projects are saved as export files, not in the browser.
- **Hosting:** Cloudflare Pages with the project's own domain.

## Browser support

- Chromium-based browsers (Chrome, Edge) are the first target, because Web MIDI is best supported there.
- Other browsers are not a v1 goal. Revisit before any broader release.

## Performance and latency

- Lightweight is a hard requirement. Set a bundle-size budget early and check it on every milestone.
- Target latency is not set yet. Measure round-trip latency from MIDI input to audible output once the synth works, then set a target.
- Keep the audio thread free of UI work. Use an AudioWorklet for the processing path.
- Avoid heavy UI frameworks or component libraries where a few lines of code will do.

## Visual style

- Blocky, pixel-art look: hard edges, a limited color palette, and chunky controls.
- Use a single pixel-friendly font or bitmap-style font for labels.
- Keep sprites, icons, and meters on a pixel grid so they stay crisp at any size.
- Note: the palette and font are not chosen yet.

## Milestones

1. Synth playable from the on-screen keyboard, with a level meter.
2. USB MIDI input.
3. Single-track step sequencer with selectable resolution.
4. Multi-track project with synth and drum tracks, track cap of 16.
5. Sample import with IndexedDB storage.
6. Audio input routed through the effects chain.
7. Export and import of project zip files.
8. Polish, then a demo-ready deployment on Cloudflare Pages.

## Definition of done (v1)

A user can build a loop with synth and drum tracks on the sequencer, export it, and import it again. MIDI and audio input are part of the v1 scope, so they should also work by the end.

## Open questions

- ~~**Synth depth.**~~ Resolved 2026-12-02: subtractive synth with a filter envelope, plus an effects chain (delay, reverb, distortion) shared with live audio input. FM engine moved to [FUTURE_IDEAS.md](FUTURE_IDEAS.md).
- ~~**Scope tension.**~~ Resolved 2026-12-02: MIDI input, live audio input, sample import with IndexedDB, and zip export/import are all must-haves for v1.
- **Latency target.** Not set. Measure first.
- **License.** Not decided. Options: MIT, GPL-3.0, or proprietary.
- **Project name.** Working title only.
- **Browser support beyond Chromium.** Revisit before any broader release.
- **Pixel-art palette and font.** Not chosen. Eight candidates of each can be compared in the dev-only style picker (`npm run dev`, ←/→ palette, ↑/↓ font). Decide before Milestone 3.
- **Bundle-size budget.** Not set. Choose a target once the stack is in place.
