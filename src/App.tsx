import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { AudioEngine } from './audio/engine'
import { Keyboard } from './ui/Keyboard'
import { Meter } from './ui/Meter'

const BASE_NOTE = 48 // C3

// Dev-only style picker; the DEV check lets the bundler drop it from production.
const StylePicker = import.meta.env.DEV ? lazy(() => import('./dev/StylePicker')) : null

export function App() {
  const [engine, setEngine] = useState<AudioEngine | null>(null)
  const [activeNotes, setActiveNotes] = useState<ReadonlySet<number>>(new Set())
  // The ref mirrors `engine` for stable callbacks that must not re-render.
  const engineRef = useRef<AudioEngine | null>(null)

  const start = async () => {
    if (engineRef.current) return
    const created = await AudioEngine.create()
    engineRef.current = created
    setEngine(created)
  }

  useEffect(() => () => void engineRef.current?.dispose(), [])

  const noteOn = useCallback((note: number) => {
    engineRef.current?.synth.noteOn(note)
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

  return (
    <main className="app">
      <header className="panel header">
        <h1>PIXEL-SYNTH</h1>
        {!engine && (
          <button className="px-button" onClick={start}>
            START AUDIO
          </button>
        )}
      </header>

      <section className="panel instrument">
        <Keyboard
          startNote={BASE_NOTE}
          octaves={2}
          activeNotes={activeNotes}
          onNoteOn={noteOn}
          onNoteOff={noteOff}
        />
        <Meter engine={engine} />
      </section>

      {StylePicker && (
        <Suspense>
          <StylePicker />
        </Suspense>
      )}
    </main>
  )
}
