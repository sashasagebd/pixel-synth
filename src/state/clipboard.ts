/**
 * The app's own clipboard (Milestone 18): notes copied in a piano roll, and
 * clips copied in the Song window. Kept until a reload; not the system
 * clipboard. Notes paste at the times they were copied from; clips keep
 * their lanes and their distance from the first clip.
 */
import type { NoteEvent } from './project.ts'

export type ClipCopy = { trackId: string; pattern: number; offset: number; bars: number }

let notes: NoteEvent[] | null = null
let clips: ClipCopy[] | null = null

export const clipboard = {
  notes: () => notes,
  setNotes: (n: NoteEvent[]) => void (notes = n.length ? n : notes),
  clips: () => clips,
  setClips: (c: ClipCopy[]) => void (clips = c.length ? c : clips),
}
