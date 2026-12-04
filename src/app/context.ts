import { createContext, useContext } from 'react'
import type { AudioEngine } from '../audio/engine'
import type { NoteRecorder } from '../audio/noteRecorder'
import type { AutoRecorder } from '../audio/autoRecorder'
import type { TakeRecorder } from '../audio/takeRecorder'
import type { MidiInput } from '../midi/midi'

/** App-wide state that window bodies read. Provided by App. */
export type AppState = {
  engine: AudioEngine | null
  midi: MidiInput | null
  midiError: string | null
  activeNotes: ReadonlySet<number>
  noteOn: (note: number, velocity?: number) => void
  noteOff: (note: number) => void
  /** Starts audio if it isn't yet (call from a click). Safe to call repeatedly. */
  startAudio: () => Promise<AudioEngine>
  /** Transport */
  playing: boolean
  play: () => Promise<void>
  stop: () => void
  /** Playback position in ticks (absolute, unlooped). Read it per frame; it doesn't re-render. */
  position: () => number
  /** Plays a short note to audition a sequencer step (ignored while playing). */
  preview: (trackId: string, pitch: number, velocity: number) => void
  /** Recording the live input into samples (null until audio starts). */
  takes: TakeRecorder | null
  /** Recording the keyboard into the keyboard track (null until audio starts). */
  noteRec: NoteRecorder | null
  /** Recording knob moves into automation lanes: REC in SONG mode (null until audio starts). */
  autoRec: AutoRecorder | null
  /** REC: starts audio if needed, then note recording (LOOP) or knob recording (SONG), with a count-in from stopped. */
  record: () => Promise<void>
}

export const AppContext = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(AppContext)
  if (!v) throw new Error('useApp must be used inside AppContext')
  return v
}
