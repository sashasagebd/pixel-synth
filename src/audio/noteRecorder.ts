/**
 * Records what's played on the on-screen or MIDI keyboard into the keyboard
 * track's current pattern (Milestone 15). LOOP mode only. From stopped: a
 * 1-bar count-in (the scheduler clicks it), then recording from bar 1.
 *
 * A note is written when it's released (or when the sustain pedal lets go),
 * at the ticks it was heard: you play along with what you hear, which reaches
 * you `latency()` after it's scheduled. Each loop pass is one undo step.
 */

import { BAR_TICKS } from '../state/project'
import { loopPass, recordNote } from '../state/noteRecording'
import { projectStore } from '../state/projectStore'

export type NoteRecState = 'idle' | 'starting' | 'recording'

export type NoteRecLink = {
  isPlaying: () => boolean
  tickAt: (time: number) => number
  /** Starts playback at `fromTick` (below 0: count-in before bar 1). */
  start: (fromTick: number) => Promise<void>
  now: () => number
  /** Output delay: from a sound being scheduled to it being heard. */
  latency: () => number
}

type Held = { trackId: string; start: number; velocity: number }

export class NoteRecorder {
  private state: NoteRecState = 'idle'
  private session = 0
  private readonly held = new Map<number, Held>()
  /** Released while the sustain pedal is down: written when it lets go. */
  private readonly pedalled = new Map<number, Held>()
  private pedal = false
  private readonly listeners = new Set<() => void>()
  private readonly link: NoteRecLink

  constructor(link: NoteRecLink) {
    this.link = link
  }

  get current(): NoteRecState {
    return this.state
  }
  get busy(): boolean {
    return this.state !== 'idle'
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  private set(s: NoteRecState) {
    this.state = s
    this.listeners.forEach((l) => l())
  }

  /** REC: starts recording, with a count-in if the transport is stopped. */
  async start() {
    if (this.busy || projectStore.get().song.mode === 'song') return
    const session = ++this.session
    if (!this.link.isPlaying()) {
      this.set('starting')
      await this.link.start(-BAR_TICKS)
      if (session !== this.session || this.state !== 'starting') return // stopped meanwhile
    }
    this.set('recording')
  }

  /** REC again, STOP, or switching to SONG: writes notes still held, then stops recording. */
  stop() {
    if (!this.busy) return
    if (this.link.isPlaying()) {
      const end = this.heard()
      for (const [pitch, h] of [...this.held, ...this.pedalled]) this.write(pitch, h, end)
    }
    this.held.clear()
    this.pedalled.clear()
    this.session++
    this.set('idle')
  }

  noteOn(pitch: number, velocity: number) {
    if (this.state !== 'recording' || !this.link.isPlaying()) return
    const now = this.heard()
    const sustained = this.pedalled.get(pitch)
    if (sustained) {
      this.pedalled.delete(pitch)
      this.write(pitch, sustained, now)
    }
    this.held.set(pitch, { trackId: projectStore.get().keysTrackId, start: now, velocity })
  }

  noteOff(pitch: number) {
    const h = this.held.get(pitch)
    if (!h) return
    this.held.delete(pitch)
    if (this.pedal) this.pedalled.set(pitch, h)
    else this.write(pitch, h, this.heard())
  }

  setSustain(on: boolean) {
    this.pedal = on
    if (on) return
    const end = this.heard()
    for (const [pitch, h] of this.pedalled) this.write(pitch, h, end)
    this.pedalled.clear()
  }

  /** Notes held right now (and ones the sustain pedal is holding), for drawing them live. */
  live(): { trackId: string; pitch: number; start: number }[] {
    if (this.state !== 'recording') return []
    return [...this.held, ...this.pedalled].map(([pitch, h]) => ({ trackId: h.trackId, pitch, start: h.start }))
  }

  /** The tick being heard right now. */
  heard(): number {
    return this.link.tickAt(this.link.now() - this.link.latency())
  }

  private write(pitch: number, h: Held, end: number) {
    const track = projectStore.get().tracks.find((t) => t.id === h.trackId)
    if (!track) return
    const group = `rec:${this.session}:${h.trackId}:${loopPass(h.start, track.lengthBars)}`
    projectStore.set((p) => recordNote(p, h.trackId, pitch, h.start, end, h.velocity), undefined, group)
  }
}
