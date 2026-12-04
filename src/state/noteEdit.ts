/**
 * Note editing for the piano roll (Milestone 17): drawing, moving, resizing,
 * deleting and velocity, on a track's current pattern. Pure, so it's tested
 * on its own. Unlike the step grid's operations, these keep note ids, so a
 * selection survives a drag.
 *
 * Drags are computed from the notes as they were when the drag began, so a
 * note passed over on the way is only trimmed if the drag ends on it.
 */

import { addNote, VELOCITY } from './pattern.ts'
import { BAR_TICKS, MAX_BARS, type NoteEvent, PPQ, TICKS_PER_STEP, type Track } from './project.ts'

export type Snap = 'step' | 'beat' | 'off'

/** The snap grid in ticks (1 = free). */
export function snapTicks(track: Track, snap: Snap): number {
  return snap === 'step' ? TICKS_PER_STEP[track.resolution] : snap === 'beat' ? PPQ : 1
}

export const snapRound = (tick: number, grid: number) => Math.round(tick / grid) * grid
export const snapFloor = (tick: number, grid: number) => Math.floor(tick / grid) * grid

const lengthOf = (track: Track) => track.lengthBars * BAR_TICKS
const MIN_LENGTH = PPQ / 16 // shortest note when snapping is off
/** Notes can go anywhere up to the longest pattern; the pattern grows to fit them (Milestone 21). */
const MAX_TICKS = MAX_BARS * BAR_TICKS

/**
 * Lengthens the pattern to the bar where the last of `notes` ends (FL style).
 * Only the notes just edited count, so notes hidden by shortening LEN don't
 * bring the length back. Never shrinks.
 */
export function growTo(track: Track, notes: readonly NoteEvent[]): Track {
  const end = notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0)
  const bars = Math.min(MAX_BARS, Math.ceil(end / BAR_TICKS))
  return bars > track.lengthBars ? { ...track, lengthBars: bars } : track
}

/**
 * Puts `moved` (by id) into `original` in place of their old versions. Other
 * notes of the same pitch that the moved ones now overlap are trimmed or
 * removed, so a pitch never plays twice at once.
 */
export function applyMoved(original: readonly NoteEvent[], moved: readonly NoteEvent[]): NoteEvent[] {
  const ids = new Set(moved.map((n) => n.id))
  const others: NoteEvent[] = []
  for (const n of original) {
    if (ids.has(n.id)) continue
    let keep: NoteEvent | null = n
    for (const m of moved) {
      if (!keep || m.pitch !== keep.pitch) continue
      const end = keep.startTick + keep.durationTicks
      if (end <= m.startTick || keep.startTick >= m.startTick + m.durationTicks) continue // no overlap
      keep = keep.startTick < m.startTick ? { ...keep, durationTicks: m.startTick - keep.startTick } : null
    }
    if (keep) others.push(keep)
  }
  return [...others, ...moved]
}

/** Draws a note at `start` (already snapped) and returns the track and the new note's id. Past the end, the pattern grows. */
export function drawNote(track: Track, pitch: number, start: number, duration: number, velocity: number = VELOCITY.normal): { track: Track; id: string } {
  const at = Math.max(0, Math.min(MAX_TICKS - 1, start))
  const next = addNote(track, pitch, at, Math.max(1, Math.min(duration, MAX_TICKS - at)), velocity)
  const note = next.notes[next.notes.length - 1]
  return { track: growTo(next, [note]), id: note.id }
}

/**
 * Moves the notes `ids` by `dTick` and `dPitch` from where they were in
 * `original`. The whole group stays after bar 1 and inside the pitch range
 * (moved past the end, the pattern grows); when that limits the move, it
 * stays a whole number of `grid` steps, so snapped notes stay on the grid.
 */
export function moveNotes(track: Track, original: readonly NoteEvent[], ids: ReadonlySet<string>, dTick: number, dPitch: number, grid = 1): Track {
  const len = MAX_TICKS
  const group = original.filter((n) => ids.has(n.id))
  if (group.length === 0) return track
  const first = Math.min(...group.map((n) => n.startTick))
  const last = Math.max(...group.map((n) => n.startTick))
  const low = Math.min(...group.map((n) => n.pitch))
  const high = Math.max(...group.map((n) => n.pitch))
  let dt = Math.max(-first, Math.min(len - 1 - last, dTick))
  if (dt !== dTick && grid > 1) dt = Math.sign(dt) * Math.floor(Math.abs(dt) / grid) * grid
  const dp = Math.max(-low, Math.min(127 - high, dPitch))
  const moved = group.map((n) => {
    const startTick = n.startTick + dt
    return { ...n, startTick, pitch: n.pitch + dp, durationTicks: Math.min(n.durationTicks, len - startTick) }
  })
  return growTo({ ...track, notes: applyMoved(original, moved) }, moved)
}

/**
 * Changes the length of the notes `ids` by `dTick` (each from its length in
 * `original`), snapping their ends to `grid`. Never shorter than one grid
 * step (or a 64th when free). Past the pattern's end, the pattern grows.
 */
export function resizeNotes(track: Track, original: readonly NoteEvent[], ids: ReadonlySet<string>, dTick: number, grid: number): Track {
  const len = MAX_TICKS
  const min = grid > 1 ? grid : MIN_LENGTH
  const moved = original
    .filter((n) => ids.has(n.id))
    .map((n) => {
      const end = grid > 1 ? snapRound(n.startTick + n.durationTicks + dTick, grid) : Math.round(n.startTick + n.durationTicks + dTick)
      return { ...n, durationTicks: Math.max(Math.min(min, len - n.startTick), Math.min(len - n.startTick, end - n.startTick)) }
    })
  if (moved.length === 0) return track
  return growTo({ ...track, notes: applyMoved(original, moved) }, moved)
}

export function deleteNotes(track: Track, ids: ReadonlySet<string>): Track {
  return ids.size === 0 ? track : { ...track, notes: track.notes.filter((n) => !ids.has(n.id)) }
}

export function setVelocities(track: Track, ids: ReadonlySet<string>, velocity: number): Track {
  const v = Math.max(0.05, Math.min(1, velocity))
  return { ...track, notes: track.notes.map((n) => (ids.has(n.id) ? { ...n, velocity: v } : n)) }
}

/** Notes inside a box of ticks and pitches (touching counts). */
export function notesInBox(track: Track, fromTick: number, toTick: number, lowPitch: number, highPitch: number): Set<string> {
  const [a, b] = fromTick <= toTick ? [fromTick, toTick] : [toTick, fromTick]
  const [lo, hi] = lowPitch <= highPitch ? [lowPitch, highPitch] : [highPitch, lowPitch]
  return new Set(
    track.notes.filter((n) => n.pitch >= lo && n.pitch <= hi && n.startTick <= b && n.startTick + n.durationTicks >= a && n.startTick < lengthOf(track)).map((n) => n.id),
  )
}

// --- Milestone 18: copy, paste, duplicate, and whole-pattern edits ---

let pasteId = 0
const newNoteId = () => `n${Date.now().toString(36)}p${(pasteId++).toString(36)}`

/** The selected notes, for the clipboard. */
export function copyNotes(track: Track, ids: ReadonlySet<string>): NoteEvent[] {
  return track.notes.filter((n) => ids.has(n.id)).map((n) => ({ ...n }))
}

/**
 * Pastes notes at the times they were copied from (as new notes), into the
 * current pattern, which grows to fit them. Returns the new notes' ids, to
 * select them.
 */
export function pasteNotes(track: Track, notes: readonly NoteEvent[]): { track: Track; ids: Set<string> } {
  const len = MAX_TICKS
  const pasted = notes
    .filter((n) => n.startTick < len)
    .map((n) => ({ ...n, id: newNoteId(), durationTicks: Math.min(n.durationTicks, len - n.startTick) }))
  if (pasted.length === 0) return { track, ids: new Set() }
  return { track: growTo({ ...track, notes: applyMoved(track.notes, pasted) }, pasted), ids: new Set(pasted.map((n) => n.id)) }
}

/**
 * Copies the selection right after itself: moved by its own length (first
 * start to last end), rounded up to the snap grid. Returns the copies' ids.
 */
export function duplicateNotes(track: Track, ids: ReadonlySet<string>, grid: number): { track: Track; ids: Set<string> } {
  const group = track.notes.filter((n) => ids.has(n.id))
  if (group.length === 0) return { track, ids: new Set() }
  const first = Math.min(...group.map((n) => n.startTick))
  const end = Math.max(...group.map((n) => n.startTick + n.durationTicks))
  const span = Math.max(grid, Math.ceil((end - first) / grid) * grid)
  return pasteNotes(track, group.map((n) => ({ ...n, startTick: n.startTick + span })))
}

/** Shifts the whole current pattern by `dTick`, wrapping around its end (a groove nudged a step later). */
export function shiftPattern(track: Track, dTick: number): Track {
  const len = lengthOf(track)
  const inside = track.notes.filter((n) => n.startTick < len)
  if (inside.length === 0 || dTick % len === 0) return track
  const moved = inside.map((n) => {
    const startTick = (((n.startTick + dTick) % len) + len) % len
    return { ...n, startTick, durationTicks: Math.min(n.durationTicks, len - startTick) }
  })
  return { ...track, notes: applyMoved(track.notes.filter((n) => n.startTick >= len), moved) }
}

/** Transposes the whole current pattern (kept inside the pitch range as a group). */
export function transposePattern(track: Track, semitones: number): Track {
  if (track.notes.length === 0) return track
  return moveNotes(track, track.notes, new Set(track.notes.map((n) => n.id)), 0, semitones)
}

export function clearPattern(track: Track): Track {
  return track.notes.length === 0 ? track : { ...track, notes: [] }
}
