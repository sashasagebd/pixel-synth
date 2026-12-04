# pixel-synth: notes for working on this repo

Browser synth + step sequencer with a pixel-art look. Plan, binding decisions and milestone status: `DESIGN.md`. Full write-ups of finished milestones (the why behind details): `HISTORY.md`, read only when needed. Deferred ideas: `FUTURE_IDEAS.md`. Commands and layout: `README.md`.

## Before calling work done

- `npm run check` clean: lint, tests, build (with typecheck), then first-load size (warns > 125 KB gzipped, fails > 150 KB). Cloudflare runs the same command, so a failure blocks the deploy.
- Check UI changes in a real browser (headless Chrome screenshots are fine) and audio changes by measuring meters, not just by reading code.
- A milestone is marked `*Built <date>, awaiting hands-on testing.*` in DESIGN.md until the user has tried it; only then `✅ ... Tested hands-on <date>`. Once tested, move its full write-up to `HISTORY.md`, leave a one-line entry under "What's built", and add anything that constrains later work to "Binding decisions" (so DESIGN.md stays short).
- Record decisions in DESIGN.md (with the date and, briefly, why). Anything deferred goes in FUTURE_IDEAS.md with "Why not now" and "How it fits"; remove an idea from there when it becomes a milestone.
- Real design or scope choices: ask the user, with pros/cons and a recommendation. Obvious defaults: pick one and say so.

## Visual style (must match)

- Pixel art: hard edges, no gradients or blur shadows, no rounded corners. Sizes on a 4px grid via `var(--px)`; window grid cells are 8px (`CELL`).
- **Colors only from palette variables** (`--px-bg`, `--px-bg-2`, `--px-fg`, `--px-dim`, `--px-accent`, `--px-accent-2`, `--px-green`, `--px-yellow`, `--px-red`, `--px-shadow`, `--px-track-0..7`). Never hard-code colors: 8 palettes (one light) must all work.
- One font for the whole UI (`--px-font`, default Silkscreen at 16px); don't set other sizes that make it blurry. Text in the UI is short, uppercase-friendly, plain language.
- Track colors: `var(--px-track-N)` from the track's `color`. The keyboard's track is marked by an inverted (light) tag, not a color.
- Reuse the building blocks instead of inventing new ones:
  - buttons: `.seq-btn` (toggles via `aria-pressed`; `.danger`), `.px-button` (big header actions)
  - inputs: `.px-input`, `.px-select`; muted helper text: `.hint`
  - `Knob` (with a `ParamSpec`), `Fader` (a level in dB), `Meter` (any meter source, `horizontal`), `Waveform`
  - windows: add a type in `src/windows/types.ts` and a body in `src/windows/bodies.tsx`; window contents adapt to their size instead of stretching
  - dialogs: `Dialog` in `src/ui/Dialog.tsx` (buttons in a `.dlg-buttons` row)
- Errors in plain words that say what to do; successes fade, errors stay.

## Code conventions

- React 19 + TypeScript, no UI libraries. Keep the first load small: **lazy by default**. Only the core (shell, header, window system, audio engine, project store, sequencer, keyboard, meters, Knob / Fader / Meter / Dialog) is in the first load; new windows, dialogs, menus, editors and import / export are `lazy()` / `import()`-ed from the start. `npm run size:report` shows what the first load is made of (see "Performance and latency" in DESIGN.md).
- Pure logic lives in plain modules with tests in `tests/` (Node's test runner, run against the `.ts` files directly). Such modules import each other with explicit `.ts` extensions so Node can load them.
- Project data (`src/state/project.ts`) is tick-based (PPQ 96). Anything loaded from outside (autosave, zip import) goes through `parseProject`, which must never throw and fixes bad values. Adding a field means: default in `createTrack`/`createEmptyProject`, validation in `projectIO.ts`, a round-trip test.
- Audio: nothing on the UI thread can affect timing. Notes are booked ahead on the audio clock by `src/audio/scheduler.ts`; meters and playheads update via `onFrame` without React re-renders.
- Dev-only code (`src/dev/`, `window.__px`) is behind `import.meta.env.DEV` and must not appear in production builds.

## Practicalities

- No GitHub credentials here: commit locally, then ask the user to `git push`. Pushing `main` deploys https://pixel-synth.sashasagebd.com (Cloudflare Workers static assets; settings in `wrangler.jsonc`, headers in `public/_headers`).
- The user usually has `npm run dev` running on port 5173.
