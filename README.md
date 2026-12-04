# pixel-synth

A lightweight browser synth and step sequencer with a pixel-art look. See [DESIGN.md](DESIGN.md).

## Develop

```sh
npm install
npm run dev        # http://localhost:5173 (Chromium recommended)
npm run build      # typecheck + production build to dist/
npm run size       # gzipped first-load size vs. budget (warns > 125 KB, fails > 150 KB)
npm run lint
npm test           # unit tests (Node test runner)
npm run check      # all of the above in order, stopping at the first failure (Cloudflare's build command)
```

Space plays and stops. In dev builds only, the computer keyboard plays notes: `A W S E D F T G Y H U J K` = C3 to C4.

## Layout

```
src/
  audio/            engine (AudioContext, master bus), per-track instruments and channels
                    (with pan), synth voices (subtractive and FM; mono and glide), synthesized
                    drums, shared delay/reverb, look-ahead scheduler (LOOP and SONG), offline
                    render (mix and stems), recording takes of the live input, recording the
                    keyboard into patterns, metronome, master limiter, per-track EQ
    worklets/       AudioWorklet processors (audio thread)
  state/            project model (ticks, PPQ 96), patterns (A-P) and track editing, song
                    clips, sound parameters (SUB and FM engines), mixer maths, validation,
                    project store (autosaved) and undo history
  app/              app-wide React context (engine, MIDI, notes)
  windows/          window system: grid logic (layout.ts, store.ts), dock + workspace, window contents
  theme/            palettes and fonts; applies and saves the user's choice
  ui/               React components and window bodies (keyboard, meters, knobs, faders,
                    dialogs, MIDI status, transport, sequencer, piano roll, tracks list, sound, effects,
                    samples, mixer, song, take recording, about)
  midi/             Web MIDI input: device handling, message parsing
  samples/          sample library: IndexedDB storage, import and validation
  io/               project files (zip reader/writer, export/import), WAV and MP3 encoding
  dev/              dev-only helpers (computer keyboard, latency readout), stripped from production
  styles/pixel.css  base pixel-art styles and default theme
public/             served as-is: headers, favicon, link-preview image (preview.png),
                    third-party license texts shown in the ABOUT window (licenses/)
scripts/            build tooling (bundle-size check)
tests/              unit tests
```

## Deploy

Cloudflare Workers (static assets), connected to the GitHub repo: every push to `main` deploys; other branches get preview URLs.

- Live at https://pixel-synth.sashasagebd.com (the only address; `workers.dev` is off)
- Build command: `npm run check` (lint, tests, build, size check): if any fails, nothing deploys and the live site keeps the previous version. Output directory: `dist`
- Node version: from `.node-version` (24)
- Headers (caching, permissions): `public/_headers`, which Workers static assets honours like Pages does
- Deployment settings: `wrangler.jsonc` (applied on every deploy). It turns off the `workers.dev` address and branch previews; dashboard toggles alone get reset by the next deploy.

HTTPS (which the Cloudflare hosting provides) is required for Web MIDI and microphone access.
