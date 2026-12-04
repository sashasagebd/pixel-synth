/**
 * Look-ahead scheduler. A timer (in a worker, so background tabs don't
 * throttle it) wakes every ~25 ms and books every note due in the next
 * ~100 ms on the audio clock, which is sample-accurate. Timer jitter doesn't
 * matter because notes are booked ahead with exact times.
 *
 * The project is read on every pump, so edits, tempo and swing changes are
 * picked up live. Each track loops at its own length.
 */

import { BAR_TICKS, type NoteEvent, PPQ, type Pattern, type Project, type Track } from '../state/project.ts'
import { patternAt } from '../state/pattern.ts'
import { clipEnd, clipsOf, hasLane, songEndTick } from '../state/song.ts'
import { isMonoTrack, type MonoNote, monoPattern } from './mono.ts'

const LOOKAHEAD_S = 0.1
const TIMER_MS = 25
const START_DELAY_S = 0.05

export type DueNote = { track: Track; note: MonoNote; tick: number }

/**
 * Every note that starts in [from, to). `tick` is the absolute (unlooped) tick
 * where it plays. LOOP mode: each track loops its current pattern from bar 1.
 * SONG mode (Milestone 13b): each clip plays its pattern from the clip's start,
 * repeating to fill the clip. Tracks that aren't heard (muted, or another track
 * is soloed) and muted kit rows are skipped. Nothing plays before tick 0 (a
 * recording's count-in starts the transport one bar early).
 */
export function notesInRange(project: Project, from: number, to: number): DueNote[] {
  const due: DueNote[] = []
  from = Math.max(0, from)
  if (to <= from) return due
  const anySolo = project.tracks.some((t) => t.solo)
  const song = project.song.mode === 'song'
  for (const track of project.tracks) {
    if (track.muted || (anySolo && !track.solo) || !hasLane(track)) continue // live input has no notes
    // Drum notes only play if their kit row exists and isn't muted.
    const rowOk = track.kind === 'drum' ? new Set(track.rows.filter((r) => !r.muted).map((r) => r.note)) : null
    const play = (pattern: Pattern, start: number, end: number) =>
      bookRegion(track, pattern, start, end, from, to, rowOk, (note, tick) => due.push({ track, note, tick }))
    if (!song) play({ notes: track.notes, lengthBars: track.lengthBars }, 0, Infinity)
    else for (const c of clipsOf(project.song, track.id)) play(patternAt(track, c.pattern), c.startBar * BAR_TICKS, clipEnd(c) * BAR_TICKS)
  }
  return due.sort((a, b) => a.tick - b.tick)
}

/**
 * Books a pattern looping over [start, end) in ticks, for notes starting in
 * [from, to). Mono tracks play one note at a time with slides worked out. At a
 * region's edges (a song clip): notes are cut at its end, a slide that would
 * continue past the end plays at its written length, and the first pass
 * doesn't glide in from the clip before.
 */
function bookRegion(
  track: Track,
  pattern: Pattern,
  start: number,
  end: number,
  from: number,
  to: number,
  rowOk: Set<number> | null,
  book: (note: MonoNote, tick: number) => void,
) {
  const len = pattern.lengthBars * BAR_TICKS
  const notes: MonoNote[] = isMonoTrack(track) ? monoPattern(pattern) : (pattern.notes as NoteEvent[])
  const stop = Math.min(to, end)
  const clip = Number.isFinite(end) // a song clip (LOOP mode loops forever)
  for (const note of notes) {
    if (note.startTick >= len || (rowOk && !rowOk.has(note.pitch))) continue
    let tick = start + note.startTick + Math.max(0, Math.ceil((from - start - note.startTick) / len)) * len
    for (; tick < stop; tick += len) {
      let n = note
      if (n.glideIn && clip && tick === start + note.startTick) n = { ...n, glideIn: undefined }
      if (n.holdToNext && tick + n.durationTicks >= end) {
        // The note it would glide into is outside the clip: play it at its written length.
        n = { ...n, holdToNext: undefined, durationTicks: Math.min(n.written ?? n.durationTicks, end - tick) }
      } else if (tick + n.durationTicks > end) {
        n = { ...n, durationTicks: end - tick }
      }
      book(n, tick)
    }
  }
}

/** Swing: every second 16th is delayed by up to half a 16th. Other ticks are unchanged. */
export function swingTick(tick: number, swing: number): number {
  const sixteenth = PPQ / 4
  return tick % (sixteenth * 2) === sixteenth ? tick + swing * (sixteenth / 2) : tick
}

export const secondsPerTick = (bpm: number) => 60 / bpm / PPQ

/**
 * When a due note starts and how long it lasts, in seconds. A mono note that
 * slides is held to the next note's (swung) start, so the glide has no gap.
 */
export function noteTiming(clock: Clock, due: DueNote, swing: number): { time: number; duration: number } {
  const time = clock.timeOf(swingTick(due.tick, swing))
  const duration = due.note.holdToNext
    ? clock.timeOf(swingTick(due.tick + due.note.durationTicks, swing)) - time
    : due.note.durationTicks * secondsPerTick(clock.bpm)
  return { time, duration }
}

/**
 * Maps ticks to audio-clock seconds from an anchor (a tick that happened at a
 * known time). Changing tempo re-anchors at the current position, so the
 * beat continues smoothly instead of jumping.
 */
export class Clock {
  anchorTick = 0
  anchorTime = 0
  bpm = 120

  timeOf(tick: number): number {
    return this.anchorTime + (tick - this.anchorTick) * secondsPerTick(this.bpm)
  }

  tickAt(time: number): number {
    return this.anchorTick + (time - this.anchorTime) / secondsPerTick(this.bpm)
  }

  setBpm(bpm: number, now: number) {
    this.anchorTick = this.tickAt(now)
    this.anchorTime = now
    this.bpm = bpm
  }
}

// The timer runs in a worker because main-thread timers are throttled to
// once a second in background tabs.
const TIMER_WORKER = `let id;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`

/** `glide`: a mono note that glides in from the one before instead of restarting. */
export type PlayNote = (track: Track, note: MonoNote, time: number, duration: number, glide: boolean, tick: number) => void

export class Scheduler {
  private readonly clock = new Clock()
  private readonly worker: Worker
  private nextTick = 0
  /** Nothing plays before this tick: the count-in (bar 1 in LOOP, or the start marker in SONG). */
  private countInTo = 0
  private playing = false
  private readonly ctx: BaseAudioContext
  private readonly getProject: () => Project
  private readonly play: PlayNote
  private readonly onStop: () => void
  private readonly onEnd: () => void
  /**
   * Called for every beat as it's booked (Milestone 15: the metronome), with
   * its tick (negative during a count-in) and audio time.
   */
  onBeat: (tick: number, time: number, countIn: boolean) => void = () => {}
  /** Called when playback starts and when the tempo changes, with tick 0's audio time (Milestone 19: synced LFOs). */
  onGrid: (time0: number, bpm: number) => void = () => {}
  /** Called for each stretch of ticks [from, to) as it's booked (Milestone 20: automation), with the tick-to-time map. */
  onBook: (project: Project, from: number, to: number, timeOf: (tick: number) => number) => void = () => {}

  /** `onStop`: silence booked notes (Stop pressed). `onEnd`: the song played to its end (tails ring on). */
  constructor(ctx: BaseAudioContext, getProject: () => Project, play: PlayNote, onStop: () => void, onEnd: () => void = () => {}) {
    this.ctx = ctx
    this.getProject = getProject
    this.play = play
    this.onStop = onStop
    this.onEnd = onEnd
    this.worker = new Worker(URL.createObjectURL(new Blob([TIMER_WORKER], { type: 'text/javascript' })))
    this.worker.onmessage = () => this.pump()
  }

  get isPlaying(): boolean {
    return this.playing
  }

  /** Current position in ticks (absolute, unlooped), for the playhead. Holds where the music starts during a count-in. */
  get position(): number {
    return this.playing ? Math.max(this.countInTo, this.tick) : 0
  }

  /** Like `position`, but negative during a count-in before bar 1. */
  get tick(): number {
    return this.playing ? this.clock.tickAt(this.ctx.currentTime) : 0
  }

  /** Audio-clock time of a tick at the current tempo (while playing). */
  timeOf(tick: number): number {
    return this.clock.timeOf(tick)
  }

  /** The tick at an audio-clock time (while playing). */
  tickAt(time: number): number {
    return this.clock.tickAt(time)
  }

  /** `fromTick` below 0 starts before bar 1 (a recording's count-in); nothing plays until tick 0. */
  /** `countInTo`: where the music starts after a count-in from `fromTick` (Milestone 20b: SONG from its marker). */
  start(fromTick = 0, countInTo = 0) {
    if (this.playing) return
    this.clock.bpm = this.getProject().bpm
    this.clock.anchorTick = fromTick
    this.clock.anchorTime = this.ctx.currentTime + START_DELAY_S
    this.nextTick = fromTick
    this.countInTo = Math.max(0, countInTo)
    this.playing = true
    this.onGrid(this.clock.timeOf(0), this.clock.bpm)
    this.worker.postMessage(TIMER_MS)
    this.pump()
  }

  stop() {
    if (!this.playing) return
    this.playing = false
    this.worker.postMessage(0)
    this.onStop() // silence notes already booked ahead
  }

  dispose() {
    this.stop()
    this.worker.terminate()
  }

  private pump() {
    if (!this.playing) return
    const project = this.getProject()
    const now = this.ctx.currentTime
    if (project.bpm !== this.clock.bpm) {
      this.clock.setBpm(project.bpm, Math.max(now, this.clock.anchorTime))
      this.onGrid(this.clock.timeOf(0), project.bpm)
    }

    // SONG mode stops by itself once the end has passed; what's playing rings out.
    if (project.song.mode === 'song' && this.clock.tickAt(now) >= songEndTick(project.song)) {
      this.playing = false
      this.worker.postMessage(0)
      this.onEnd()
      return
    }

    const to = Math.floor(this.clock.tickAt(now + LOOKAHEAD_S))
    if (to <= this.nextTick) return
    const from = Math.max(this.nextTick, this.countInTo)
    const due = notesInRange(project, from, to)
    try {
      if (to > from) this.onBook(project, from, to, (tick) => this.clock.timeOf(tick))
    } catch (err) {
      console.error('Could not play automation', err)
    }
    for (let beat = Math.ceil(this.nextTick / PPQ) * PPQ; beat < to; beat += PPQ) this.onBeat(beat, this.clock.timeOf(beat), beat < this.countInTo || beat < 0)
    // Move on first: if booking a note fails, the loop must not re-book the
    // same moment every pump (that sounds like one note stuck on repeat).
    this.nextTick = to
    for (const d of due) {
      try {
        const { time, duration } = noteTiming(this.clock, d, project.swing)
        this.play(d.track, d.note, time, duration, d.note.glideIn === true, d.tick)
      } catch (err) {
        console.error('Could not play a note', d, err)
      }
    }
  }
}
