import { useSyncExternalStore } from 'react'
import type { NoteRecorder, NoteRecState } from '../audio/noteRecorder'

const noop = () => () => {}

/** Whether the keyboard is being recorded (idle, starting, recording), re-rendering on change. */
export function useNoteRec(rec: NoteRecorder | null): NoteRecState {
  return useSyncExternalStore(rec ? (l) => rec.subscribe(l) : noop, () => rec?.current ?? 'idle')
}
