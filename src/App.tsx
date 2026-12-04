import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppContext, type AppState } from './app/context'
import { clickPref } from './app/clickPref'
import { Metronome } from './audio/click'
import { NoteRecorder } from './audio/noteRecorder'
import { AutoRecorder } from './audio/autoRecorder'
import { handleControl } from './app/midiKnobs'
import { midiLearn } from './midi/midiLearn'
import { AudioEngine } from './audio/engine'
import { soundAt } from './audio/automation'
import { Scheduler } from './audio/scheduler'
import { TakeRecorder } from './audio/takeRecorder'
import { MidiInput, MidiUnavailableError } from './midi/midi'
import { BAR_TICKS } from './state/project'
import { projectStore } from './state/projectStore'
import { ProjectMenu } from './ui/ProjectMenu'
import { TakeDialogHost } from './ui/TakeDialogHost'
import { Transport } from './ui/Transport'
import { UndoButtons } from './ui/UndoButtons'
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
  const schedulerRef = useRef<Scheduler | null>(null)
  const starting = useRef<Promise<AudioEngine> | null>(null)
  const [playing, setPlaying] = useState(false)
  const playRequest = useRef(0)
  const [takes, setTakes] = useState<TakeRecorder | null>(null)
  const takesRef = useRef<TakeRecorder | null>(null)
  const [noteRec, setNoteRec] = useState<NoteRecorder | null>(null)
  const noteRecRef = useRef<NoteRecorder | null>(null)
  const [autoRec, setAutoRec] = useState<AutoRecorder | null>(null)
  const autoRecRef = useRef<AutoRecorder | null>(null)
  const metronomeRef = useRef<Metronome | null>(null)
  // The recorder starts the transport for a count-in; set below, once playFrom exists.
  const playFromRef = useRef<(fromTick: number, countInTo?: number) => Promise<void>>(async () => {})

  /** Starts audio (and asks for MIDI). Must run from a user gesture. Safe to call repeatedly. */
  const start = useCallback(() => {
    starting.current ??= (async () => {
      // Start both from the same click; MIDI failing must not block audio.
      const midiRequest = MidiInput.request()
      const created = await AudioEngine.create(devLatencyHint())
      engineRef.current = created
      created.sync(projectStore.get())
      schedulerRef.current = new Scheduler(
        created.ctx,
        projectStore.get,
        (track, note, time, duration, glide, tick) =>
          created.tracks
            .instrument(track.id)
            ?.trigger(note.pitch, note.velocity, time, duration, glide, soundAt(projectStore.get(), track, tick, created.automation.holds)),
        () => {
          created.tracks.stopTriggered()
          created.automation.releaseAll()
        },
        () => {
          // The song played to its end.
          autoRecRef.current?.stop()
          created.automation.releaseLater()
          takesRef.current?.transportStopped()
          noteRecRef.current?.stop()
          setPlaying(false)
        },
      )
      const scheduler = schedulerRef.current
      // Metronome: a count-in before bar 1 always clicks; after that, only with CLICK on.
      const clicks = (tick: number) => tick < 0 || clickPref.get()
      const metronome = new Metronome(created.ctx, created.master)
      metronomeRef.current = metronome
      scheduler.onGrid = (time0, bpm) => created.tracks.setGrid(time0, bpm)
      scheduler.onBook = (p, from, to, timeOf) => created.automation.book(p, from, to, timeOf)
      scheduler.onBeat = (tick, time, countIn) => (countIn || clickPref.get()) && metronome.click(time, tick % BAR_TICKS === 0)
      const outputDelay = () => (created.ctx.baseLatency ?? 0) + (created.ctx.outputLatency ?? 0)
      noteRecRef.current = new NoteRecorder({
        isPlaying: () => scheduler.isPlaying,
        tickAt: (time) => scheduler.tickAt(time),
        start: (fromTick) => playFromRef.current(fromTick),
        now: () => created.ctx.currentTime,
        latency: outputDelay,
      })
      setNoteRec(noteRecRef.current)
      autoRecRef.current = new AutoRecorder({
        isPlaying: () => scheduler.isPlaying,
        tickAt: (time) => scheduler.tickAt(time),
        start: (fromTick, countInTo) => playFromRef.current(fromTick, countInTo),
        now: () => created.ctx.currentTime,
        latency: outputDelay,
        automation: () => created.automation,
      })
      setAutoRec(autoRecRef.current)
      takesRef.current = new TakeRecorder(
        created,
        {
          isPlaying: () => scheduler.isPlaying,
          tick: () => scheduler.tick,
          timeOf: (tick) => scheduler.timeOf(tick),
          start: (fromTick) => playFromRef.current(fromTick),
          clicks,
        },
        () => projectStore.get().tracks.find((t) => t.kind === 'input')?.id,
      )
      setTakes(takesRef.current)
      setEngine(created)
      midiRequest.then(
        (m) => {
          midiRef.current = m
          setMidi(m)
        },
        (err) => setMidiError(err instanceof MidiUnavailableError ? err.message : `MIDI unavailable: ${String(err)}`),
      )
      return created
    })()
    return starting.current
  }, [])

  // Keep per-track audio in step with the project (tracks added, removed,
  // volume, mute, solo, kit rows).
  useEffect(() => {
    if (!engine) return
    engine.sync(projectStore.get()) // changes made between creating the engine and getting here
    return projectStore.subscribe(() => engine.sync(projectStore.get()))
  }, [engine])

  /** The instrument the keyboards play (the project's keyboard track). */
  const keys = () => engineRef.current?.tracks.instrument(projectStore.get().keysTrackId)

  // When the keyboard switches track, release anything held on the old one.
  useEffect(() => {
    let last = projectStore.get().keysTrackId
    return projectStore.subscribe(() => {
      const next = projectStore.get().keysTrackId
      if (next === last) return
      engineRef.current?.tracks.instrument(last)?.allNotesOff()
      last = next
      setActiveNotes(new Set())
    })
  }, [])

  useEffect(
    () => () => {
      schedulerRef.current?.dispose()
      midiRef.current?.dispose()
      void engineRef.current?.dispose()
    },
    [],
  )

  /** Starts playback at `fromTick` (below 0 for a recording's count-in before bar 1). */
  const playFrom = useCallback(async (fromTick: number, countInTo = 0) => {
    const request = ++playRequest.current
    const e = await start()
    // Samples decode in the background; without waiting, the first loop's
    // sample hits would be skipped (most visibly on the very first Play).
    await e.tracks.samplesReady(projectStore.get())
    if (request !== playRequest.current) return // Stop was pressed while loading
    schedulerRef.current?.start(fromTick, countInTo)
    setPlaying(true)
  }, [start])
  useEffect(() => {
    playFromRef.current = playFrom
  }, [playFrom])

  // LOOP plays from bar 1; SONG from its start marker.
  const play = useCallback(() => {
    const { song } = projectStore.get()
    return playFrom(song.mode === 'song' ? song.startBar * BAR_TICKS : 0)
  }, [playFrom])

  const stop = useCallback(() => {
    playRequest.current++
    schedulerRef.current?.stop()
    takesRef.current?.transportStopped() // an in-time take can't finish without the loop
    noteRecRef.current?.stop()
    autoRecRef.current?.stop()
    metronomeRef.current?.stop()
    engineRef.current?.stopPreview() // Stop means silence, previews included
    setPlaying(false)
  }, [])

  const position = useCallback(() => schedulerRef.current?.position ?? 0, [])

  /** REC: starts audio if needed, then records the keyboard into the keyboard track (LOOP) or knob moves into lanes (SONG). */
  const record = useCallback(async () => {
    await start()
    if (projectStore.get().song.mode === 'song') await autoRecRef.current?.start()
    else await noteRecRef.current?.start()
  }, [start])

  // Dev-only handle for driving the app from automated browser checks.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    void Promise.all([import('./samples/library'), import('./samples/import')]).then(([lib, imp]) =>
      Object.assign(window, {
        __px: { projectStore, play, stop, record, engine: () => engineRef.current, takes: () => takesRef.current, noteRec: () => noteRecRef.current, autoRec: () => autoRecRef.current, midiControl: handleControl, midiLearn, samples: lib.sampleLibrary, importFiles: imp.importFiles },
      }),
    )
  }, [play, stop, record])

  /** Short audition when a step is clicked in the sequencer. */
  const preview = useCallback((trackId: string, pitch: number, velocity: number) => {
    const e = engineRef.current
    if (e && !schedulerRef.current?.isPlaying) e.tracks.instrument(trackId)?.trigger(pitch, velocity, e.ctx.currentTime, 0.15)
  }, [])

  const noteOn = useCallback((note: number, velocity = 0.8) => {
    keys()?.noteOn(note, velocity)
    noteRecRef.current?.noteOn(note, velocity)
    setActiveNotes((s) => new Set(s).add(note))
  }, [])

  const noteOff = useCallback((note: number) => {
    keys()?.noteOff(note)
    noteRecRef.current?.noteOff(note)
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
          noteRecRef.current?.setSustain(e.on)
          return keys()?.setSustain(e.on)
        case 'allnotesoff':
          keys()?.allNotesOff()
          return setActiveNotes(new Set())
        case 'cc':
          return handleControl(e.channel, e.cc, e.value, autoRecRef.current)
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
    () => ({ engine, midi, midiError, activeNotes, noteOn, noteOff, startAudio: start, playing, play, stop, position, preview, takes, noteRec, autoRec, record }),
    [engine, midi, midiError, activeNotes, noteOn, noteOff, start, playing, play, stop, position, preview, takes, noteRec, autoRec, record],
  )

  return (
    <AppContext value={app}>
      <main className="app">
        <header className="app-header">
          <h1>PIXEL-SYNTH</h1>
          <ProjectMenu />
          <UndoButtons />
          <Transport />
          <span className="spacer" />
          {engine && LatencyReadout && (
            <Suspense>
              <LatencyReadout engine={engine} />
            </Suspense>
          )}
          {!engine && (
            <button className="px-button" onClick={() => void start()}>
              START AUDIO
            </button>
          )}
        </header>
        <WindowSystem />
        <TakeDialogHost />
      </main>
    </AppContext>
  )
}
