/**
 * Pure editing operations for a track's notes, as seen through the step grid.
 * Each returns a new track. Notes are tick-based; a "step" is just a tick range.
 */

import { BAR_TICKS, MAX_BARS, type NoteEvent, type StepResolution, TICKS_PER_STEP, type Track } from './project.ts'

export const VELOCITY = { soft: 0.45, normal: 0.75, accent: 1 } as const
const LEVELS = [VELOCITY.soft, VELOCITY.normal, VELOCITY.accent]

export const stepsPerBar = (r: StepResolution) => BAR_TICKS / TICKS_PER_STEP[r]

let nextId = 0
const noteId = () => `n${Date.now().toString(36)}${(nextId++).toString(36)}`

/** The note of this pitch that starts inside [from, to), if any. */
export function noteStartingIn(track: Track, pitch: number, from: number, to: number): NoteEvent | undefined {
  return track.notes.find((n) => n.pitch === pitch && n.startTick >= from && n.startTick < to)
}

/** The note of this pitch sounding at `tick` (started earlier and tied across it), if any. */
export function noteCovering(track: Track, pitch: number, tick: number): NoteEvent | undefined {
  return track.notes.find((n) => n.pitch === pitch && n.startTick <= tick && tick < n.startTick + n.durationTicks)
}

/**
 * Adds a note spanning [start, start + duration). Notes of the same pitch that
 * would overlap are trimmed or removed, so a pitch never plays twice at once.
 */
export function addNote(track: Track, pitch: number, start: number, duration: number, velocity: number = VELOCITY.normal): Track {
  const end = start + duration
  const notes: NoteEvent[] = []
  for (const n of track.notes) {
    if (n.pitch !== pitch) {
      notes.push(n)
      continue
    }
    const nEnd = n.startTick + n.durationTicks
    if (nEnd <= start || n.startTick >= end) notes.push(n) // no overlap
    else if (n.startTick < start) notes.push({ ...n, durationTicks: start - n.startTick }) // trim the tail
    // else: starts inside the new note, drop it
  }
  notes.push({ id: noteId(), pitch, startTick: start, durationTicks: duration, velocity })
  return { ...track, notes }
}

export function removeNote(track: Track, id: string): Track {
  return { ...track, notes: track.notes.filter((n) => n.id !== id) }
}

/** soft -> normal -> accent -> soft. Off-level velocities snap to the next level up. */
export function cycleVelocity(track: Track, id: string): Track {
  return {
    ...track,
    notes: track.notes.map((n) => {
      if (n.id !== id) return n
      const next = LEVELS.find((v) => v > n.velocity + 0.01) ?? LEVELS[0]
      return { ...n, velocity: next }
    }),
  }
}

/** Notes are kept when a track gets shorter, so lengthening it again brings them back. */
export function setLengthBars(track: Track, bars: number): Track {
  return { ...track, lengthBars: Math.max(1, Math.min(MAX_BARS, Math.round(bars))) }
}

export function setResolution(track: Track, resolution: StepResolution): Track {
  return { ...track, resolution }
}

/** Highest and lowest pitch in use, for "more notes above/below" hints. */
export function pitchRange(track: Track): { min: number; max: number } | null {
  if (track.notes.length === 0) return null
  const pitches = track.notes.map((n) => n.pitch)
  return { min: Math.min(...pitches), max: Math.max(...pitches) }
}

/** Changes a note's length (keeping start, pitch, velocity and slide). The note gets a new id. */
export function resizeNote(track: Track, id: string, duration: number): Track {
  const n = track.notes.find((x) => x.id === id)
  if (!n || duration === n.durationTicks) return track
  const next = addNote(removeNote(track, id), n.pitch, n.startTick, Math.max(1, duration), n.velocity)
  return n.slide ? toggleSlide(next, next.notes[next.notes.length - 1].id) : next
}

/** Mono synth tracks: turns a note's slide (glide into the next note) on or off. */
export function toggleSlide(track: Track, id: string): Track {
  return {
    ...track,
    notes: track.notes.map((n) => {
      if (n.id !== id) return n
      if (n.slide) {
        const { slide: _, ...rest } = n
        return rest
      }
      return { ...n, slide: true }
    }),
  }
}
