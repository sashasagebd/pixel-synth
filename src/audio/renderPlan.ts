/**
 * How long an audio export is: in LOOP mode the loop (the longest track)
 * repeated; in SONG mode the whole song once, from bar 1. Plus a tail for
 * effects to ring out. Pure, for the dialog and the renderer.
 */

import { secondsPerTick } from './scheduler.ts'
import { type Project, trackLengthTicks } from '../state/project.ts'
import { songEndTick } from '../state/song.ts'

export const MAX_RENDER_SECONDS = 10 * 60

/** The loop length in ticks: the longest note track (tracks loop independently inside it). */
export function loopTicks(p: Project): number {
  return Math.max(0, ...p.tracks.filter((t) => t.kind !== 'input').map(trackLengthTicks))
}

export function renderSeconds(p: Project, loops: number, tail: number): { music: number; total: number } {
  const ticks = p.song.mode === 'song' ? songEndTick(p.song) : loops * loopTicks(p)
  const music = ticks * secondsPerTick(p.bpm)
  return { music, total: Math.min(MAX_RENDER_SECONDS, music + tail) }
}
