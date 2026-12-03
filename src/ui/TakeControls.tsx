/**
 * REC controls in the input track's Sound window (Milestone 9): FREE or IN
 * TIME (1, 2 or 4 bars), a live status line, and after each take a choice:
 * PUT ON KIT, KEEP (library only) or DISCARD.
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { useTake } from '../app/useTake'
import { useNoteRec } from '../app/useNoteRec'
import { barsUntil, inCountIn, TAKE_BARS, type TakeBars } from '../audio/recordPlan'
import { countInBeat, type Take, type TakeRecorder, type TakeState } from '../audio/takeRecorder'
import { BAR_TICKS } from '../state/project'
import { formatDuration, ImportError } from '../samples/library'
import { canPutOnKit, saveTake, takeBars, takeName } from '../samples/takes'
import { Dialog } from './Dialog'
import { onFrame } from './frameLoop'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 'S'}`

/** What's happening now, read per frame (count-in beat, bars to wait, time recorded). */
function statusText(state: TakeState, takes: TakeRecorder, now: number): string {
  if (state.phase === 'free') return `● REC ${formatDuration(Math.max(0, now - state.startedAt))}`
  if (state.phase !== 'time') return ''
  const { plan, bars } = state
  const tick = takes.tick()
  if (tick < plan.countInTick) return 'GET READY'
  if (inCountIn(plan, tick)) return `COUNT-IN ${countInBeat(plan, tick)}`
  if (tick < plan.startTick) return `REC IN ${plural(barsUntil(plan, tick), 'BAR')}`
  if (tick < plan.endTick) return `● REC BAR ${Math.floor((tick - plan.startTick) / BAR_TICKS) + 1} OF ${bars}`
  return 'FINISHING...'
}

export function TakeControls({ inputOn }: { inputOn: boolean }) {
  const { engine, takes, noteRec } = useApp()
  const state = useTake(takes)
  const notesRecording = useNoteRec(noteRec) !== 'idle'
  const [mode, setMode] = useState<'free' | 'time'>('time')
  const [bars, setBars] = useState<TakeBars>(1)
  const statusRef = useRef<HTMLSpanElement>(null)
  const busy = state.phase === 'free' || state.phase === 'time'

  useEffect(() => {
    if (!takes || !engine || !busy) {
      if (statusRef.current) statusRef.current.textContent = ''
      return
    }
    return onFrame(() => {
      const text = statusText(takes.current, takes, engine.ctx.currentTime)
      if (statusRef.current && statusRef.current.textContent !== text) statusRef.current.textContent = text
    })
  }, [takes, engine, busy])

  if (!takes) return null
  const rec = () => (mode === 'free' ? takes.startFree() : void takes.startInTime(bars))

  return (
    <div className="take">
      {busy ? (
        <button className="seq-btn danger take-rec" onClick={() => takes.stop()}>
          {state.phase === 'free' ? '■ STOP' : 'CANCEL'}
        </button>
      ) : (
        <button
          className="seq-btn danger take-rec"
          disabled={!inputOn || notesRecording}
          title={notesRecording ? 'The keyboard is being recorded (REC next to PLAY)' : inputOn ? 'Record the input (after drive, without delay or reverb)' : 'Turn the input on first'}
          onClick={rec}
        >
          ● REC
        </button>
      )}
      <span className="take-group" role="group" aria-label="Recording mode">
        <button className="seq-btn" aria-pressed={mode === 'free'} disabled={busy} title="Record from REC until STOP" onClick={() => setMode('free')}>
          FREE
        </button>
        <button
          className="seq-btn"
          aria-pressed={mode === 'time'}
          disabled={busy}
          title="1-bar count-in, then exactly the chosen bars, in time with the loop"
          onClick={() => setMode('time')}
        >
          IN TIME
        </button>
      </span>
      {mode === 'time' && (
        <span className="take-group" role="group" aria-label="Take length in bars">
          {TAKE_BARS.map((b) => (
            <button key={b} className="seq-btn" aria-pressed={bars === b} disabled={busy} onClick={() => setBars(b)}>
              {b}
            </button>
          ))}
          <span className="hint">BARS</span>
        </span>
      )}
      <span ref={statusRef} className="take-status" role="status" />
      {state.phase === 'error' && <span className="take-error">{state.message}</span>}
    </div>
  )
}

/**
 * Shows the after-take choice wherever you are, so a take finishing while its
 * window is closed (or open twice) still asks exactly once. Rendered by App.
 */
export function TakeDialogHost() {
  const { takes } = useApp()
  const state = useTake(takes)
  return state.phase === 'done' && takes ? <TakeDialog take={state.take} onClose={() => takes.clear()} /> : null
}

/** After a take: listen, then put it on a kit, keep it in the library, or discard it. */
function TakeDialog({ take, onClose }: { take: Take; onClose: () => void }) {
  const { engine } = useApp()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [listening, setListening] = useState(false)
  const source = useRef<AudioBufferSourceNode | null>(null)
  const name = takeName()
  const kitOk = canPutOnKit()

  const stopListening = () => {
    source.current?.stop()
    source.current = null
  }
  useEffect(() => stopListening, [])

  const listen = () => {
    if (!engine) return
    if (source.current) return stopListening()
    const buffer = new AudioBuffer({ length: take.channels[0].length, numberOfChannels: take.channels.length, sampleRate: take.sampleRate })
    take.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i))
    const src = new AudioBufferSourceNode(engine.ctx, { buffer })
    src.connect(engine.master)
    src.onended = () => {
      if (source.current === src) source.current = null
      setListening(false)
    }
    src.start()
    source.current = src
    setListening(true)
  }

  const save = async (putOnKit: boolean) => {
    stopListening()
    setSaving(true)
    try {
      await saveTake(take, putOnKit)
      onClose()
    } catch (err) {
      setError(err instanceof ImportError ? err.message : `Couldn't save the take (${String(err)}).`)
      setSaving(false)
    }
  }

  const length = take.bars ? `${plural(take.bars, 'BAR')}, ${formatDuration(take.seconds)}` : formatDuration(take.seconds)
  return (
    // Esc or clicking outside keeps the take: a recording is never lost by accident.
    <Dialog title={`Keep ${name}?`} onCancel={() => !saving && void save(false)}>
      <p>
        {length}, {take.channels.length === 2 ? 'stereo' : 'mono'}.{' '}
        <button className="seq-btn" aria-pressed={listening} onClick={listen}>
          {listening ? '■ STOP' : '▶ LISTEN'}
        </button>
      </p>
      <p className="hint">
        {kitOk
          ? `PUT ON KIT adds a track "${name}" that loops it (${plural(takeBars(take), 'BAR')}). KEEP saves it to the sample library only.`
          : 'All 16 tracks are in use, so it can only go to the sample library (KEEP).'}
      </p>
      {error && <p className="take-error">{error}</p>}
      <div className="dlg-buttons">
        <button className="seq-btn" disabled={saving || !kitOk} onClick={() => void save(true)}>
          PUT ON KIT
        </button>
        <button className="seq-btn" disabled={saving} onClick={() => void save(false)}>
          KEEP
        </button>
        <button
          className="seq-btn danger"
          disabled={saving}
          onClick={() => {
            stopListening()
            onClose()
          }}
        >
          DISCARD
        </button>
      </div>
    </Dialog>
  )
}
