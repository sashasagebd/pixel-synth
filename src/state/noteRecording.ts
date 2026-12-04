/**
 * Recording notes played on a keyboard into a pattern (Milestone 15). Pure,
 * so it's tested on its own; `audio/noteRecorder.ts` feeds it the ticks at
 * which notes were heard.
 *
 * Recording adds to the pattern: starts snap to the nearest step, lengths to
 * whole steps (at least one), and notes are cut at the loop's end. A note on
 * the same pitch and step as an existing one replaces it; one that would run
 * into a later note of the same pitch stops there, so nothing else is lost.
 */

import { addNote } from './pattern.ts'
import { BAR_TICKS, PPQ, type Project, TICKS_PER_STEP, type Track } from './project.ts'

const SIXTEENTH = PPQ / 4
/** Shortest note recorded with free timing (a 64th). */
const MIN_FREE_TICKS = PPQ / 16

/**
 * The inverse of swing (see `swingTick`): with swing, the second 16th of each
 * pair is heard late, so what's played there is moved back before snapping.
 * Continuous, so playing between steps still rounds to the nearer one.
 */
export function unswingTick(tick: number, swing: number): number {
  if (swing <= 0) return tick
  const pair = SIXTEENTH * 2
  const base = Math.floor(tick / pair) * pair
  const t = tick - base
  const late = SIXTEENTH + swing * (SIXTEENTH / 2) // where the swung 16th is heard
  return base + (t < late ? (t / late) * SIXTEENTH : SIXTEENTH + ((t - late) / (pair - late)) * SIXTEENTH)
}

/** Which pass of the loop an absolute tick is in, for a track looping `lengthBars`. */
export const loopPass = (tick: number, lengthBars: number) => Math.floor(Math.max(0, tick) / (lengthBars * BAR_TICKS))

/** Can this track record a note of this pitch? (Kits only have their rows' notes.) */
export function canRecord(track: Track | undefined, pitch: number): track is Track {
  if (!track || track.kind === 'input') return false
  return track.kind !== 'drum' || track.rows.some((r) => r.note === pitch)
}

/**
 * Where a note heard from `startTick` to `endTick` lands in the track's
 * current pattern: snapped start and length in ticks, or null if it snaps to
 * before bar 1. Also used to draw notes live while they're held.
 */
export function placeNote(track: Track, swing: number, pitch: number, startTick: number, endTick: number): { pos: number; duration: number } | null {
  const step = TICKS_PER_STEP[track.resolution]
  const len = track.lengthBars * BAR_TICKS
  // REC FREE (Milestone 17, synth tracks): the timing as played, to the tick.
  const free = track.kind === 'synth' && track.recFree
  const snap = free ? (tick: number) => Math.round(tick) : (tick: number) => Math.round(unswingTick(tick, swing) / step) * step
  let start = snap(startTick) || 0 // (never -0)
  if (free && start < 0 && start > -step / 2) start = 0 // a hair early for bar 1
  if (start < 0) return null
  const pos = start % len
  let duration = Math.max(free ? MIN_FREE_TICKS : step, snap(endTick) - start)
  duration = Math.min(duration, len - pos) // cut at the loop's end
  // Stop before a later note of the same pitch rather than removing it.
  const next = track.notes.filter((n) => n.pitch === pitch && n.startTick > pos).reduce((m, n) => Math.min(m, n.startTick), Infinity)
  return { pos, duration: Math.min(duration, next - pos) }
}

/**
 * Adds a note heard from `startTick` to `endTick` (absolute ticks; the track
 * loops its current pattern from tick 0) to the track's current pattern.
 * Notes that snap to before bar 1 (played early in a count-in) are dropped.
 */
export function recordNote(p: Project, trackId: string, pitch: number, startTick: number, endTick: number, velocity: number): Project {
  const track = p.tracks.find((t) => t.id === trackId)
  if (!canRecord(track, pitch)) return p
  const at = placeNote(track, p.swing, pitch, startTick, endTick)
  if (!at) return p
  const v = Math.max(0.05, Math.min(1, velocity))
  const recorded = addNote(track, pitch, at.pos, at.duration, v)
  return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? recorded : t)) }
}
