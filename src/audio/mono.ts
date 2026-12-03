/**
 * What a mono synth track plays (Milestone 10). Pure, so it's tested on its own.
 *
 * One note at a time: a step with several notes plays only the highest (they
 * start together, so a fixed rule), and each note is cut off when the next
 * one starts. A note marked `slide` glides into the next note, TB-303 style:
 * it's held until the next note starts, and the next note glides in without
 * restarting the envelopes. Wraps around the loop's end.
 */

import { BAR_TICKS, type NoteEvent, type Pattern, type Track } from '../state/project.ts'

export type MonoNote = NoteEvent & {
  /** Glide in from the note before (it slides into this one): change pitch, don't restart. */
  glideIn?: true
  /** Held right up to the next note's start (it slides), so its end follows swing like a start. */
  holdToNext?: true
  /** Its written length, for when a song clip ends before the next note (then it plays normally). */
  written?: number
}

export const isMonoTrack = (t: Track): boolean => t.kind === 'synth' && t.synth.mono

/** The notes a mono track plays (its current pattern), with lengths and glides worked out. In start order. */
export const monoNotes = (track: Track): MonoNote[] => monoPattern({ notes: track.notes, lengthBars: track.lengthBars })

/** The same for any pattern (the song plays other patterns than the current one). */
export function monoPattern(pattern: Pattern): MonoNote[] {
  const len = pattern.lengthBars * BAR_TICKS
  const byStart = new Map<number, NoteEvent>()
  for (const n of pattern.notes) {
    if (n.startTick >= len) continue
    const kept = byStart.get(n.startTick)
    if (!kept || n.pitch > kept.pitch) byStart.set(n.startTick, n)
  }
  const kept = [...byStart.values()].sort((a, b) => a.startTick - b.startTick)
  const out: MonoNote[] = kept.map((n) => ({ ...n }))
  if (kept.length === 1) out[0].durationTicks = Math.min(kept[0].durationTicks, len)
  if (kept.length < 2) return out // a slide needs a different note to go to

  kept.forEach((n, i) => {
    const j = (i + 1) % kept.length
    const gap = (kept[j].startTick - n.startTick + len) % len || len
    if (n.slide) {
      out[i].durationTicks = gap
      out[i].holdToNext = true
      out[i].written = n.durationTicks
      out[j].glideIn = true
    } else {
      out[i].durationTicks = Math.min(n.durationTicks, gap)
    }
  })
  return out
}

/** Notes a mono track won't play (lower notes of a chord step), for dimming in the grid. */
export function monoHidden(track: Track): Set<string> {
  if (!isMonoTrack(track)) return new Set()
  const played = new Set(monoNotes(track).map((n) => n.id))
  return new Set(track.notes.filter((n) => !played.has(n.id)).map((n) => n.id))
}

/** A pitch glide on the audio clock (a steady pitch has from = to). */
export type Glide = { from: number; to: number; start: number; end: number }

/** Frequency of an exponential glide at time `t`. */
export function glideAt(g: Glide, t: number): number {
  if (t >= g.end || g.end <= g.start) return g.to
  if (t <= g.start) return g.from
  return g.from * (g.to / g.from) ** ((t - g.start) / (g.end - g.start))
}
