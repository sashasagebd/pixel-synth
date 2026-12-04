import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { BEATS_PER_BAR, MAX_BPM, MIN_BPM, PPQ } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { setSongMode } from '../state/song'
import { onFrame } from './frameLoop'
import { useTake } from '../app/useTake'
import { clickPref, useClick } from '../app/clickPref'
import { useNoteRec } from '../app/useNoteRec'
import { patternLetter } from '../state/project'
import { isTextField } from './textField'


/** Play/stop, tempo and position, in the header. Space toggles play/stop. */
export function Transport() {
  const { playing, play, stop, position, takes, noteRec, autoRec, record } = useApp()
  const take = useTake(takes)
  // REC records notes in LOOP mode and knob moves in SONG mode (Milestone 20b).
  const noteState = useNoteRec(noteRec)
  const autoState = useNoteRec(autoRec)
  const recState = autoState !== 'idle' ? autoState : noteState
  const recording = recState !== 'idle'
  const click = useClick()
  const keysTrack = useProject((p) => p.tracks.find((t) => t.id === p.keysTrackId))
  const inputBusy = take.phase === 'time' || take.phase === 'free'
  const tempoLocked = take.phase === 'time' // an in-time take is booked against the current tempo
  const bpm = useProject((p) => p.bpm)
  const mode = useProject((p) => p.song.mode)
  const [bpmText, setBpmText] = useState<string | null>(null) // while typing
  const posRef = useRef<HTMLSpanElement>(null)

  const toggle = () => (playing ? stop() : void play())

  // Note recording is for LOOP mode and knob recording for SONG: switching ends the other.
  useEffect(() => {
    if (mode === 'song' && noteState !== 'idle') noteRec?.stop()
    if (mode === 'loop' && autoState !== 'idle') autoRec?.stop()
  }, [mode, noteState, autoState, noteRec, autoRec])

  const recTitle =
    mode === 'song'
      ? recording
        ? 'Stop recording knob moves (the song keeps playing)'
        : `Record knob moves: while SONG plays, turning a knob or fader writes it into its lane. Ctrl+Z removes each touch.${playing ? '' : ' Starts with a 1-bar count-in.'}`
      : inputBusy
        ? 'The input is being recorded'
        : recording
          ? 'Stop recording (the loop keeps playing)'
          : keysTrack
            ? `Record the keyboard into ${keysTrack.name}, pattern ${patternLetter(keysTrack.pattern)}. Each pass adds notes; Ctrl+Z removes the last pass.${playing ? '' : ' Starts with a 1-bar count-in.'}`
            : 'No track to record into'

  // Space anywhere (except while typing) toggles play/stop. Its keyup is
  // swallowed too, so a focused button isn't also clicked.
  const toggleRef = useRef(toggle)
  useEffect(() => {
    toggleRef.current = toggle
  })
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTextField(e.target)) return
      e.preventDefault()
      toggleRef.current()
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && !isTextField(e.target) && e.preventDefault()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // Position as BAR.BEAT, updated per frame without re-rendering.
  useEffect(() => {
    if (!playing) {
      if (posRef.current) posRef.current.textContent = '1.1'
      return
    }
    return onFrame(() => {
      const beats = Math.floor(position() / PPQ)
      const text = `${Math.floor(beats / BEATS_PER_BAR) + 1}.${(beats % BEATS_PER_BAR) + 1}`
      if (posRef.current && posRef.current.textContent !== text) posRef.current.textContent = text
    })
  }, [playing, position])

  const commitBpm = (text: string) => {
    const v = Math.round(Number(text))
    if (Number.isFinite(v) && v > 0) {
      projectStore.set((p) => ({ ...p, bpm: Math.max(MIN_BPM, Math.min(MAX_BPM, v)) }))
    }
    setBpmText(null)
  }

  return (
    <div className="transport">
      <button
        className={`px-button transport-play${playing ? ' playing' : ''}`}
        onClick={toggle}
        aria-label={playing ? 'Stop (Space)' : 'Play (Space)'}
        title={playing ? 'Stop (Space)' : 'Play (Space)'}
      >
        {playing ? '■ STOP' : '▶ PLAY'}
      </button>
      <button
        className={`seq-btn transport-rec${recording ? ' danger' : ''}`}
        aria-pressed={recording}
        disabled={!recording && (inputBusy || (mode === 'loop' && !keysTrack))}
        title={recTitle}
        onClick={() => (recording ? (autoState !== 'idle' ? autoRec?.stop() : noteRec?.stop()) : void record())}
      >
        {recState === 'starting' ? '● ...' : '● REC'}
      </button>
      <button
        className="seq-btn"
        aria-pressed={click}
        title={click ? 'Metronome on: clicks on every beat while playing' : 'Metronome off (count-ins still click)'}
        onClick={() => clickPref.set(!click)}
      >
        CLICK
      </button>
      <span className="seq-group" role="radiogroup" aria-label="Playback mode">
        <button
          className="seq-btn"
          aria-pressed={mode === 'loop'}
          title="LOOP: every track loops its current pattern (for writing)"
          onClick={() => projectStore.set((p) => setSongMode(p, 'loop'))}
        >
          LOOP
        </button>
        <button
          className="seq-btn"
          aria-pressed={mode === 'song'}
          title="SONG: play the arrangement in the Song window, from its start marker"
          onClick={() => projectStore.set((p) => setSongMode(p, 'song'))}
        >
          SONG
        </button>
      </span>
      <label className="transport-bpm">
        BPM
        <input
          className="px-input"
          type="number"
          min={MIN_BPM}
          max={MAX_BPM}
          value={bpmText ?? bpm}
          disabled={tempoLocked}
          title={tempoLocked ? 'Tempo is locked while recording' : undefined}
          onChange={(e) => setBpmText(e.target.value)}
          onBlur={(e) => commitBpm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              // Step live while playing, so tempo can be nudged by ear.
              e.preventDefault()
              commitBpm(String(bpm + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)))
            }
          }}
        />
      </label>
      <span className="transport-pos" aria-label="Position (bar.beat)">
        <span ref={posRef}>1.1</span>
      </span>
    </div>
  )
}
