import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppContext, type AppState } from './app/context'
import { AudioEngine } from './audio/engine'
import { MidiInput, MidiUnavailableError } from './midi/midi'
import { WindowSystem } from './windows/WindowSystem'

const BASE_NOTE = 48 // C3, for the dev-only computer keyboard

// Dev-only; the DEV check lets the bundler drop it from production.
const LatencyReadout = import.meta.env.DEV ? lazy(() => import('./dev/LatencyReadout')) : null

/** Dev-only: `?latency=0.005` requests a buffer size in seconds, for latency experiments. */
function devLatencyHint(): number | undefined {
  if (!import.meta.env.DEV) return undefined
  const v = Number(new URLSearchParams(location.search).get('latency'))
  return v > 0 ? v : undefined
}

export function App() {
  const [engine, setEngine] = useState<AudioEngine | null>(null)
  const [activeNotes, setActiveNotes] = useState<ReadonlySet<number>>(new Set())
  // The ref mirrors `engine` for stable callbacks that must not re-render.
  const engineRef = useRef<AudioEngine | null>(null)
  const [midi, setMidi] = useState<MidiInput | null>(null)
  const [midiError, setMidiError] = useState<string | null>(null)
  const midiRef = useRef<MidiInput | null>(null)

  const start = async () => {
    if (engineRef.current) return
    // Start both from the same click; MIDI failing must not block audio.
    const midiRequest = MidiInput.request()
    const created = await AudioEngine.create(devLatencyHint())
    engineRef.current = created
    setEngine(created)
    try {
      midiRef.current = await midiRequest
      setMidi(midiRef.current)
    } catch (err) {
      setMidiError(err instanceof MidiUnavailableError ? err.message : `MIDI unavailable: ${String(err)}`)
    }
  }

  useEffect(
    () => () => {
      midiRef.current?.dispose()
      void engineRef.current?.dispose()
    },
    [],
  )

  const noteOn = useCallback((note: number, velocity?: number) => {
    engineRef.current?.synth.noteOn(note, velocity)
    setActiveNotes((s) => new Set(s).add(note))
  }, [])

  const noteOff = useCallback((note: number) => {
    engineRef.current?.synth.noteOff(note)
    setActiveNotes((s) => {
      const next = new Set(s)
      next.delete(note)
      return next
    })
  }, [])

  useEffect(() => {
    if (!midi) return
    return midi.subscribe((e) => {
      switch (e.type) {
        case 'noteon':
          return noteOn(e.note, e.velocity)
        case 'noteoff':
          return noteOff(e.note)
        case 'sustain':
          return engineRef.current?.synth.setSustain(e.on)
        case 'allnotesoff':
          engineRef.current?.synth.allNotesOff()
          return setActiveNotes(new Set())
      }
    })
  }, [midi, noteOn, noteOff])

  useEffect(() => {
    if (!import.meta.env.DEV || !engine) return
    let detach: (() => void) | undefined
    let cancelled = false
    import('./dev/computerKeyboard').then(({ attachComputerKeyboard }) => {
      if (!cancelled) detach = attachComputerKeyboard(BASE_NOTE, noteOn, noteOff)
    })
    return () => {
      cancelled = true
      detach?.()
    }
  }, [engine, noteOn, noteOff])

  const app = useMemo<AppState>(
    () => ({ engine, midi, midiError, activeNotes, noteOn, noteOff }),
    [engine, midi, midiError, activeNotes, noteOn, noteOff],
  )

  return (
    <AppContext value={app}>
      <main className="app">
        <header className="app-header">
          <h1>PIXEL-SYNTH</h1>
          <span className="spacer" />
          {engine && LatencyReadout && (
            <Suspense>
              <LatencyReadout engine={engine} />
            </Suspense>
          )}
          {!engine && (
            <button className="px-button" onClick={start}>
              START AUDIO
            </button>
          )}
        </header>
        <WindowSystem />
      </main>
    </AppContext>
  )
}
