/**
 * Pure editing operations for a track's notes, as seen through the step grid.
 * Each returns a new track. Notes are tick-based; a "step" is just a tick range.
 */

import { BAR_TICKS, MAX_BARS, MAX_PATTERN_NAME, MAX_PATTERNS, type NoteEvent, type Pattern, type StepResolution, TICKS_PER_STEP, type Track } from './project.ts'

export const VELOCITY = { soft: 0.45, normal: 0.75, accent: 1 } as const
const LEVELS = [VELOCITY.soft, VELOCITY.normal, VELOCITY.accent]

export const stepsPerBar = (r: StepResolution) => BAR_TICKS / TICKS_PER_STEP[r]

let nextId = 0
export const noteId = () => `n${Date.now().toString(36)}${(nextId++).toString(36)}`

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

// --- Patterns (Milestone 13): a track's current pattern is its notes and
// lengthBars; the others are stored by letter in `patterns`. ---

/** Any pattern's contents, the current one included. Letters never used are empty. */
export function patternAt(track: Track, i: number): Pattern {
  if (i === track.pattern) return { notes: track.notes, lengthBars: track.lengthBars }
  return track.patterns[i] ?? { notes: [], lengthBars: 1 }
}

export const patternHasNotes = (track: Track, i: number) => patternAt(track, i).notes.length > 0

/** Does the track have notes in any pattern? */
export const trackHasNotes = (track: Track) => track.notes.length > 0 || track.patterns.some((p) => p !== null && p.notes.length > 0)

/** Stores the current pattern back in its slot, without the trailing empty slots. */
function stashCurrent(track: Track): (Pattern | null)[] {
  const patterns = [...track.patterns]
  while (patterns.length <= track.pattern) patterns.push(null)
  patterns[track.pattern] = { notes: track.notes, lengthBars: track.lengthBars }
  return patterns
}

/**
 * Makes pattern `i` the current one (what the sequencer shows and LOOP plays).
 * A letter never used starts empty, as long as the pattern you came from.
 */
export function selectPattern(track: Track, i: number): Track {
  if (i === track.pattern || i < 0 || i >= MAX_PATTERNS) return track
  const patterns = stashCurrent(track)
  const next = patterns[i] ?? { notes: [], lengthBars: track.lengthBars }
  if (i < patterns.length) patterns[i] = null // (never assign past the end: that leaves holes)
  while (patterns.length > 0 && patterns[patterns.length - 1] === null) patterns.pop()
  return { ...track, pattern: i, patterns, notes: next.notes, lengthBars: next.lengthBars }
}

/** A pattern's name ("" if it has none). */
export const patternName = (track: Track, i: number) => track.patternNames[i] ?? ''

/** Names (or unnames, with "") pattern `i`. */
export function setPatternName(track: Track, i: number, name: string): Track {
  if (i < 0 || i >= MAX_PATTERNS) return track
  const names = [...track.patternNames]
  while (names.length <= i) names.push('')
  names[i] = name.trim().slice(0, MAX_PATTERN_NAME).trim()
  while (names.length > 0 && names[names.length - 1] === '') names.pop()
  return { ...track, patternNames: names }
}

/** The first empty letter after the current one (wrapping), or -1 if all 16 have notes. */
export function nextEmptyPattern(track: Track): number {
  for (let k = 1; k < MAX_PATTERNS; k++) {
    const i = (track.pattern + k) % MAX_PATTERNS
    if (!patternHasNotes(track, i)) return i
  }
  return -1
}

/** DUPLICATE: copies the current pattern into the next empty letter and makes that current. */
export function duplicatePattern(track: Track): Track {
  const to = nextEmptyPattern(track)
  if (to < 0) return track
  const copy = track.notes.map((n) => ({ ...n, id: noteId() }))
  const moved = selectPattern(track, to)
  return { ...moved, notes: copy, lengthBars: track.lengthBars }
}
