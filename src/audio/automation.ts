/**
 * Plays automation lanes (Milestone 20) on the audio clock. The scheduler
 * (and an export) calls `book` for each stretch of ticks it books notes for;
 * lane values are written ahead as AudioParam ramps, so timing never depends
 * on the UI thread. How each setting is moved:
 *
 * - ramp: an AudioParam follows the lane (mix, EQ, effect levels and tones,
 *   the master; a synth's CUTOFF, RES and FM AMOUNT as an offset that every
 *   sounding voice of the track listens to, so held notes move too);
 * - step: the value is set once per stretch (delay TIME, reverb SIZE, DRIVE,
 *   the LFO's DEPTH and RATE), at the stretch's start where an AudioParam
 *   allows, else when it's booked (up to ~0.1 s early);
 * - note start: other synth settings (envelopes, octave, glide, ...) are
 *   read when each note starts (`noteSound` in state/automation.ts).
 *
 * While a lane holds a setting, the knob's own value doesn't touch it;
 * when SONG stops (or the lane goes) the setting glides back to the knob.
 */

import { type AutoLane, laneActs, laneValue, noteSound, paramOf } from '../state/automation.ts'
import type { Project, Track } from '../state/project.ts'
import type { SynthParams } from '../state/sound.ts'
import type { SharedFx } from './fx.ts'
import type { OffsetKey, TrackAutoKey } from './synth.ts'
import type { TrackRack } from './tracks.ts'

const SMOOTH = 0.01
/** A ramp is booked in pieces at most this many ticks long, so curved mappings (dB, pan, Hz) stay close. */
const PIECE_TICKS = 12

/** An AudioParam set from a knob, which a lane can take over. */
export class Knobbed {
  private auto = false
  private value: number
  readonly param: AudioParam
  private readonly ctx: BaseAudioContext
  private readonly smooth: number

  constructor(ctx: BaseAudioContext, param: AudioParam, smooth = SMOOTH) {
    this.ctx = ctx
    this.param = param
    this.smooth = smooth
    this.value = param.value
  }

  /** The knob's value (in the param's unit). Ignored while a lane holds it. */
  set(v: number) {
    this.value = v
    if (!this.auto) this.param.setTargetAtTime(v, this.ctx.currentTime, this.smooth)
  }

  take() {
    this.auto = true
  }

  /** The lane lets go: glide back to the knob's value. */
  release() {
    if (!this.auto) return
    this.auto = false
    const now = this.ctx.currentTime
    this.param.cancelAndHoldAtTime(now)
    this.param.setTargetAtTime(this.value, now, this.smooth)
  }
}

/**
 * How a lane reaches the audio. `ramp`: AudioParams following `map(value)`
 * (one number per param). `step`: `set(value, time)` once per stretch.
 */
export type AutoTarget =
  | { kind: 'ramp'; params: AudioParam[]; map: (v: number) => number[]; take: () => void; release: () => void }
  | { kind: 'step'; set: (v: number, time: number) => void; take: () => void; release: () => void }

/** Builds the target for a lane, or null if it isn't moved by booking (note-start settings, or nothing there). */
export type Resolve = (p: Project, lane: AutoLane) => AutoTarget | null

export class Automator {
  private readonly active = new Map<string, { release: () => void; last?: number }>()
  private readonly resolve: Resolve
  /** Counts bookings and releases, so a late release is skipped once playback has started again. */
  private gen = 0

  constructor(resolve: Resolve) {
    this.resolve = resolve
  }

  /** Books every lane over ticks [from, to). LOOP mode lets go of everything. */
  book(p: Project, from: number, to: number, timeOf: (tick: number) => number) {
    this.gen++
    if (p.song.mode !== 'song') return this.releaseAll()
    const seen = new Set<string>()
    for (const lane of p.song.lanes) {
      const param = laneActs(p, lane) ? paramOf(p, lane) : undefined
      const target = param && this.resolve(p, lane)
      if (!param || !target) continue
      seen.add(lane.id)
      let state = this.active.get(lane.id)
      const first = !state
      if (!state) {
        target.take()
        state = { release: target.release }
        this.active.set(lane.id, state)
      }
      const value = (tick: number) => laneValue(lane.points, param.spec, tick)
      if (target.kind === 'step') {
        const v = value(from)
        if (first || v !== state.last) target.set(v, Math.max(0, timeOf(from)))
        state.last = v
        continue
      }
      // Ramp: start from the value at `from`, then through every point and piece up to `to`.
      const t0 = Math.max(0, timeOf(from))
      if (first) {
        const v0 = target.map(value(from))
        target.params.forEach((prm, i) => {
          prm.cancelScheduledValues(t0)
          prm.setValueAtTime(v0[i], t0)
        })
      }
      const ticks = new Set<number>([to])
      for (const pt of lane.points) if (pt.tick > from && pt.tick < to) ticks.add(pt.tick)
      for (let t = from + PIECE_TICKS; t < to; t += PIECE_TICKS) ticks.add(t)
      for (const t of [...ticks].sort((a, b) => a - b)) {
        const v = target.map(value(t))
        const time = timeOf(t)
        target.params.forEach((prm, i) => prm.linearRampToValueAtTime(v[i], time))
      }
    }
    for (const [id, state] of this.active) {
      if (seen.has(id)) continue
      state.release()
      this.active.delete(id)
    }
  }

  /**
   * The song played to its end: let go once its tail has rung out, so a
   * fade-out isn't undone under the last echoes.
   */
  releaseLater(ms = 5000) {
    const gen = ++this.gen
    setTimeout(() => this.gen === gen && this.releaseAll(), ms)
  }

  /** Playback stopped (or LOOP mode): every setting goes back to its knob. */
  releaseAll() {
    this.gen++
    for (const state of this.active.values()) state.release()
    this.active.clear()
  }
}

const OFFSET_KEYS: readonly string[] = ['cutoff', 'resonance', 'amount'] satisfies OffsetKey[]
const TRACK_KEYS: readonly string[] = ['drive', 'lfoDepth', 'lfoRate', 'lfoDiv'] satisfies TrackAutoKey[]

/** Finds where each lane goes in a set of audio parts (the live engine's, or an export's). */
export function resolver(rack: TrackRack, fx: SharedFx, master: Knobbed): Resolve {
  return (p, lane) => {
    if (lane.trackId === null) {
      if (lane.param === 'master') return { kind: 'ramp', params: [master.param], map: (v) => [v], take: () => master.take(), release: () => master.release() }
      return lane.param.startsWith('fx.') ? fx.autoTarget(lane.param.slice(3), p.bpm) : null
    }
    if (!lane.param.startsWith('synth.')) return rack.channel(lane.trackId)?.autoTarget(lane.param) ?? null
    const synth = rack.synth(lane.trackId)
    const track = p.tracks.find((t) => t.id === lane.trackId)
    if (!synth || track?.kind !== 'synth') return null
    const key = lane.param.slice(6)
    if (OFFSET_KEYS.includes(key)) {
      // Relative to the knob each voice starts from: cutoff in cents, the others as a difference.
      const k = key as OffsetKey
      const knob = track.synth[k]
      const param = synth.offset(k)
      const ctx = synth.context
      return {
        kind: 'ramp',
        params: [param],
        map: k === 'cutoff' ? (v) => [1200 * Math.log2(v / knob)] : (v) => [v - knob],
        take: () => {},
        release: () => {
          param.cancelAndHoldAtTime(ctx.currentTime)
          param.setTargetAtTime(0, ctx.currentTime, SMOOTH)
        },
      }
    }
    if (TRACK_KEYS.includes(key)) {
      const k = key as TrackAutoKey
      return { kind: 'step', set: (v) => synth.setAuto(k, v), take: () => {}, release: () => synth.setAuto(k, undefined) }
    }
    return null // read when each note starts
  }
}

/** A synth note's settings at `tick` when SONG lanes change some of them; undefined to use the knobs. */
export function soundAt(p: Project, track: Track, tick: number): SynthParams | undefined {
  if (track.kind !== 'synth' || p.song.mode !== 'song' || p.song.lanes.length === 0) return undefined
  const s = noteSound(p, track, tick)
  return s === track.synth ? undefined : s
}
