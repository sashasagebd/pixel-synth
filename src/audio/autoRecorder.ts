/**
 * Records knob moves into automation lanes (Milestone 20b): REC in SONG
 * mode. While it's on and SONG plays, grabbing a knob or fader that can have
 * a lane "touches" it: you hear the knob, not the lane, and what you play is
 * written into the lane when you let go (one undo step per touch). From
 * stopped, SONG starts at its marker after a 1-bar count-in.
 *
 * Moves are stored at the ticks they were heard at: you react to what you
 * hear, which reaches you `latency()` after it's scheduled.
 */

import { type AutoPoint, paramOf, recordTouch } from '../state/automation'
import { BAR_TICKS } from '../state/project'
import { projectStore } from '../state/projectStore'
import type { Automator, AutoSetting } from './automation'
import type { NoteRecState } from './noteRecorder'

export type AutoRecLink = {
  isPlaying: () => boolean
  tickAt: (time: number) => number
  /** Starts playback at `fromTick`, with nothing playing before `countInTo`. */
  start: (fromTick: number, countInTo: number) => Promise<void>
  now: () => number
  latency: () => number
  automation: () => Automator
}

/** A knob being held: what it has played so far, and the knob's own value (for a lane it creates). */
type Touch = { setting: AutoSetting; samples: AutoPoint[]; knob: number }

/** A knob that rested longer than this (in ticks) held its value until it moved again. */
const REST_TICKS = 6

const keyOf = (s: AutoSetting) => `${s.trackId ?? ''}|${s.param}`

export class AutoRecorder {
  private state: NoteRecState = 'idle'
  private session = 0
  private readonly touches = new Map<string, Touch>()
  private readonly listeners = new Set<() => void>()
  private readonly link: AutoRecLink

  constructor(link: AutoRecLink) {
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

  /** REC in SONG mode: arms at once while playing; from stopped, plays from the marker after a count-in. */
  async start() {
    const { song } = projectStore.get()
    if (this.busy || song.mode !== 'song') return
    const session = ++this.session
    this.link.automation().prepare(projectStore.get())
    if (!this.link.isPlaying()) {
      this.set('starting')
      const from = song.startBar * BAR_TICKS
      await this.link.start(from - BAR_TICKS, from)
      if (session !== this.session || this.state !== 'starting') return // stopped meanwhile
    }
    this.set('recording')
  }

  /** REC again, STOP, the song's end, or switching to LOOP: writes knobs still held, then stops. */
  stop() {
    if (!this.busy) return
    for (const t of this.touches.values()) this.finish(t)
    this.touches.clear()
    this.session++
    this.set('idle')
  }

  /** Grabbing a knob: true if this is now a recorded touch (else the knob works as usual). */
  touch(setting: AutoSetting, value: number): boolean {
    const p = projectStore.get()
    if (this.state !== 'recording' || !this.link.isPlaying() || p.song.mode !== 'song') return false
    const param = paramOf(p, setting)
    if (!param) return false
    const track = p.tracks.find((t) => t.id === setting.trackId)
    this.touches.set(keyOf(setting), { setting, samples: [{ tick: this.heard(), value }], knob: param.value(p, track) })
    this.link.automation().hold(p, setting, value)
    return true
  }

  /** Turning a held knob: false if it isn't a recorded touch (any more). */
  move(setting: AutoSetting, value: number): boolean {
    const t = this.touches.get(keyOf(setting))
    if (!t) return false
    const tick = this.heard()
    const prev = t.samples[t.samples.length - 1]
    if (tick >= prev.tick) {
      if (tick - prev.tick > REST_TICKS) t.samples.push({ tick, value: prev.value })
      t.samples.push({ tick, value })
    }
    this.link.automation().hold(projectStore.get(), setting, value)
    return true
  }

  /** Letting go of a knob: its touch is written into the lane. */
  release(setting: AutoSetting) {
    const t = this.touches.get(keyOf(setting))
    if (!t) return
    this.touches.delete(keyOf(setting))
    this.finish(t)
  }

  private finish(t: Touch) {
    const last = t.samples[t.samples.length - 1]
    const end = this.heard()
    if (end > last.tick) t.samples.push({ tick: end, value: last.value })
    const name = paramOf(projectStore.get(), t.setting)?.name ?? 'AUTOMATION'
    projectStore.set((p) => recordTouch(p, t.setting.trackId, t.setting.param, t.samples, t.knob), `REC ${name}`)
    this.link.automation().unhold(t.setting)
  }

  /** The tick being heard right now. */
  private heard(): number {
    return this.link.tickAt(this.link.now() - this.link.latency())
  }
}
