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
import { BAR_TICKS, type NoteEvent, PPQ, TICKS_PER_STEP, type Track } from './project.ts'

export type Snap = 'step' | 'beat' | 'off'

/** The snap grid in ticks (1 = free). */
export function snapTicks(track: Track, snap: Snap): number {
  return snap === 'step' ? TICKS_PER_STEP[track.resolution] : snap === 'beat' ? PPQ : 1
}

export const snapRound = (tick: number, grid: number) => Math.round(tick / grid) * grid
export const snapFloor = (tick: number, grid: number) => Math.floor(tick / grid) * grid

const lengthOf = (track: Track) => track.lengthBars * BAR_TICKS
const MIN_LENGTH = PPQ / 16 // shortest note when snapping is off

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

/** Draws a note at `start` (already snapped) and returns the track and the new note's id. */
export function drawNote(track: Track, pitch: number, start: number, duration: number, velocity: number = VELOCITY.normal): { track: Track; id: string } {
  const len = lengthOf(track)
  const at = Math.max(0, Math.min(len - 1, start))
  const next = addNote(track, pitch, at, Math.max(1, Math.min(duration, len - at)), velocity)
  return { track: next, id: next.notes[next.notes.length - 1].id }
}

/**
 * Moves the notes `ids` by `dTick` and `dPitch` from where they were in
 * `original`. The whole group stays inside the pattern and the pitch range.
 */
export function moveNotes(track: Track, original: readonly NoteEvent[], ids: ReadonlySet<string>, dTick: number, dPitch: number): Track {
  const len = lengthOf(track)
  const group = original.filter((n) => ids.has(n.id))
  if (group.length === 0) return track
  const first = Math.min(...group.map((n) => n.startTick))
  const last = Math.max(...group.map((n) => n.startTick))
  const low = Math.min(...group.map((n) => n.pitch))
  const high = Math.max(...group.map((n) => n.pitch))
  const dt = Math.max(-first, Math.min(len - 1 - last, dTick))
  const dp = Math.max(-low, Math.min(127 - high, dPitch))
  const moved = group.map((n) => {
    const startTick = n.startTick + dt
    return { ...n, startTick, pitch: n.pitch + dp, durationTicks: Math.min(n.durationTicks, len - startTick) }
  })
  return { ...track, notes: applyMoved(original, moved) }
}

/**
 * Changes the length of the notes `ids` by `dTick` (each from its length in
 * `original`), snapping their ends to `grid`. Never shorter than one grid
 * step (or a 64th when free), never past the pattern's end.
 */
export function resizeNotes(track: Track, original: readonly NoteEvent[], ids: ReadonlySet<string>, dTick: number, grid: number): Track {
  const len = lengthOf(track)
  const min = grid > 1 ? grid : MIN_LENGTH
  const moved = original
    .filter((n) => ids.has(n.id))
    .map((n) => {
      const end = grid > 1 ? snapRound(n.startTick + n.durationTicks + dTick, grid) : Math.round(n.startTick + n.durationTicks + dTick)
      return { ...n, durationTicks: Math.max(Math.min(min, len - n.startTick), Math.min(len - n.startTick, end - n.startTick)) }
    })
  if (moved.length === 0) return track
  return { ...track, notes: applyMoved(original, moved) }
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
