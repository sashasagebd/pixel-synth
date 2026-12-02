# pixel-synth (working title)

A lightweight browser synth and step sequencer with a pixel-art look. See [DESIGN.md](DESIGN.md).

## Develop

```sh
npm install
npm run dev        # http://localhost:5173 (Chromium recommended)
npm run build      # typecheck + production build to dist/
npm run size       # gzipped bundle vs. budget (SIZE_BUDGET_KB, default 100)
npm run lint
npm test           # unit tests (Node test runner)
```

In dev builds only, the computer keyboard plays notes: `A W S E D F T G Y H U J K` = C3 to C4.

## Layout

```
src/
  audio/            engine (AudioContext, master bus), synth voices
    worklets/       AudioWorklet processors (audio thread)
  state/project.ts  project model; timing in ticks (PPQ 96), not step indices
  ui/               React components (keyboard, meters)
  midi/             Web MIDI input: device handling, message parsing
  dev/              dev-only helpers (style picker, latency readout), stripped from production
  styles/pixel.css  palette and pixel-art base styles (placeholder palette)
scripts/            build tooling (bundle-size check)
tests/              unit tests
```

## Deploy

Cloudflare Pages: build command `npm run build`, output directory `dist`.
