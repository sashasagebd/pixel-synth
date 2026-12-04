import { useSyncExternalStore } from 'react'
import type { NoteRecState } from '../audio/noteRecorder'

const noop = () => () => {}

/** Whether a recorder (keyboard notes, or knob moves) is recording (idle, starting, recording), re-rendering on change. */
export function useNoteRec(rec: { subscribe: (l: () => void) => () => void; current: NoteRecState } | null): NoteRecState {
  return useSyncExternalStore(rec ? (l) => rec.subscribe(l) : noop, () => rec?.current ?? 'idle')
}
