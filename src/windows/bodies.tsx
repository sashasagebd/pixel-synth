// The content of each window type. Each fills its window body and adapts to
// the window's size instead of stretching.

import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { applyTheme, loadThemeChoice, saveThemeChoice, type ThemeChoice } from '../theme/theme'
import { FONTS, PALETTES } from '../theme/themes'
import { Keyboard } from '../ui/Keyboard'
import { Meter } from '../ui/Meter'
import { MidiStatus } from '../ui/MidiStatus'
import { hasWebMidi, NO_MIDI_NOTE } from '../midi/midi'
import { AudioDelay } from '../ui/AudioDelay'
import { Sequencer } from '../ui/Sequencer'
import type { WindowType } from './types'

// Loaded on demand, to keep the first load small (only the sequencer, keyboard and small windows are in it).
const AboutPanel = lazy(() => import('../ui/AboutPanel').then((m) => ({ default: m.AboutPanel })))
const MixerPanel = lazy(() => import('../ui/MixerPanel').then((m) => ({ default: m.MixerPanel })))
const PianoRoll = lazy(() => import('../ui/PianoRoll').then((m) => ({ default: m.PianoRoll })))
const SoundPanel = lazy(() => import('../ui/SoundPanel').then((m) => ({ default: m.SoundPanel })))
const EffectsPanel = lazy(() => import('../ui/EffectsPanel').then((m) => ({ default: m.EffectsPanel })))
const SamplesPanel = lazy(() => import('../ui/SamplesPanel').then((m) => ({ default: m.SamplesPanel })))
const TracksPanel = lazy(() => import('../ui/TracksPanel').then((m) => ({ default: m.TracksPanel })))
const SongPanel = lazy(() => import('../ui/SongPanel').then((m) => ({ default: m.SongPanel })))

const MIN_WHITE_KEY_PX = 22
const MAX_OCTAVES = 7

function KeyboardBody() {
  const { activeNotes, noteOn, noteOff } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const [octaves, setOctaves] = useState(2)

  // Wider window, more octaves (centered on middle C), instead of wider keys.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const fit = Math.floor(entry.contentRect.width / (7 * MIN_WHITE_KEY_PX))
      setOctaves(Math.max(1, Math.min(MAX_OCTAVES, fit)))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const startNote = 60 - 12 * Math.ceil(octaves / 2)
  return (
    <div ref={ref} style={{ height: '100%' }}>
      <Keyboard startNote={startNote} octaves={octaves} activeNotes={activeNotes} onNoteOn={noteOn} onNoteOff={noteOff} />
    </div>
  )
}

function MeterBody() {
  const { engine } = useApp()
  const source = useMemo(() => (engine ? engine.onMasterMeter.bind(engine) : null), [engine])
  return <Meter source={source} label="Master level" />
}

function MidiBody() {
  const { engine, midi, midiError } = useApp()
  if (!hasWebMidi) return <p className="hint">{NO_MIDI_NOTE}</p>
  if (!engine) return <p className="hint">Click START AUDIO to enable MIDI.</p>
  return <MidiStatus midi={midi} error={midiError} />
}

function SettingsBody() {
  const [choice, setChoice] = useState(loadThemeChoice)
  const pick = (next: ThemeChoice) => {
    setChoice(next)
    saveThemeChoice(next)
    applyTheme(next)
  }

  return (
    <div className="settings">
      <h3>PALETTE</h3>
      <div className="settings-list">
        {PALETTES.map((p) => (
          <button
            key={p.name}
            className="settings-row"
            aria-pressed={choice.palette === p.name}
            onClick={() => pick({ ...choice, palette: p.name })}
          >
            <span className="swatches" aria-hidden>
              {(['bg', 'bg-2', 'fg', 'accent', 'accent-2', 'green', 'yellow', 'red'] as const).map((k) => (
                <span key={k} style={{ background: p.colors[k] }} />
              ))}
            </span>
            {p.name}
          </button>
        ))}
      </div>
      <h3>FONT</h3>
      <div className="settings-list">
        {FONTS.map((f) => (
          <button
            key={f.name}
            className="settings-row"
            aria-pressed={choice.font === f.name}
            onClick={() => pick({ ...choice, font: f.name })}
          >
            <span>
              {f.name}
              <br />
              <small>{f.note}</small>
            </span>
          </button>
        ))}
      </div>
      <p className="settings-sample">
        BPM 120 · STEP 16N · CUTOFF 2400 Hz
        <br />
        The quick brown fox jumps over the lazy dog. 0123456789
      </p>
      <AudioDelay />
    </div>
  )
}

function SequencerBody({ trackId }: { trackId?: string }) {
  return trackId ? <Sequencer trackId={trackId} /> : <p className="hint">No tracks yet.</p>
}

const Lazy = ({ children }: { children: React.ReactNode }) => <Suspense fallback={<p className="hint">Loading...</p>}>{children}</Suspense>

const BODIES: Record<WindowType, (props: { trackId?: string }) => React.ReactNode> = {
  sequencer: SequencerBody,
  piano: ({ trackId }) =>
    trackId ? (
      <Suspense fallback={<p className="hint">Loading...</p>}>
        <PianoRoll trackId={trackId} />
      </Suspense>
    ) : (
      <p className="hint">No tracks yet.</p>
    ),
  sound: ({ trackId }) =>
    trackId ? (
      <Suspense fallback={<p className="hint">Loading...</p>}>
        <SoundPanel trackId={trackId} />
      </Suspense>
    ) : (
      <p className="hint">No tracks yet.</p>
    ),
  tracks: () => (
    <Lazy>
      <TracksPanel />
    </Lazy>
  ),
  fx: () => (
    <Lazy>
      <EffectsPanel />
    </Lazy>
  ),
  samples: () => (
    <Lazy>
      <SamplesPanel />
    </Lazy>
  ),
  keyboard: KeyboardBody,
  meter: MeterBody,
  midi: MidiBody,
  song: () => (
    <Suspense fallback={<p className="hint">Loading...</p>}>
      <SongPanel />
    </Suspense>
  ),
  mixer: () => (
    <Suspense fallback={<p className="hint">Loading...</p>}>
      <MixerPanel />
    </Suspense>
  ),
  settings: SettingsBody,
  about: () => (
    <Suspense fallback={<p className="hint">Loading...</p>}>
      <AboutPanel />
    </Suspense>
  ),
}

/** Memoized so dragging and resizing windows doesn't re-render their contents. */
export const WindowBody = memo(function WindowBody({ type, trackId }: { type: WindowType; trackId?: string }) {
  const Body = BODIES[type]
  return <Body trackId={trackId} />
})
