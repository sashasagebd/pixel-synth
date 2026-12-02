/**
 * Per-track audio: each track has an instrument feeding its own channel strip
 * (volume, mute/solo, level meter) into the master bus.
 *
 *   instrument -> channel gain (volume x audible) -> meter
 *                                                 -> master
 *
 * The channel strip is the mixer's unit: a future Mixer window adds controls
 * (pan, sends) here without touching instruments.
 */

import { type DrumTrack, type Project, type Track } from '../state/project'
import { isAudible } from '../state/tracks'
import { playDrum } from './drums'
import type { MeterReading } from './engine'
import { SubtractiveSynth } from './synth'

type MeterListener = (r: MeterReading) => void
const SMOOTH = 0.01 // s, for volume/mute changes without clicks

export class Channel {
  readonly input: GainNode
  private readonly meter: AudioWorkletNode
  private readonly listeners = new Set<MeterListener>()
  private readonly ctx: BaseAudioContext

  constructor(ctx: BaseAudioContext, master: AudioNode) {
    this.ctx = ctx
    this.input = new GainNode(ctx, { gain: 0 })
    this.input.connect(master)
    this.meter = new AudioWorkletNode(ctx, 'meter', { numberOfOutputs: 0 })
    this.meter.port.onmessage = (e: MessageEvent<MeterReading>) => {
      for (const l of this.listeners) l(e.data)
    }
    this.input.connect(this.meter)
  }

  setLevel(gain: number) {
    this.input.gain.setTargetAtTime(gain, this.ctx.currentTime, SMOOTH)
  }

  onMeter(l: MeterListener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  dispose() {
    this.input.disconnect()
    this.meter.disconnect()
    this.meter.port.onmessage = null
    this.listeners.clear()
  }
}

/** What every track instrument can do. Drum kits ignore note-offs and sustain. */
interface Instrument {
  noteOn(pitch: number, velocity: number): void
  noteOff(pitch: number): void
  trigger(pitch: number, velocity: number, time: number, duration: number): void
  setSustain(on: boolean): void
  allNotesOff(): void
  stopTriggered(): void
}

class SynthInstrument implements Instrument {
  private readonly synth: SubtractiveSynth
  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.synth = new SubtractiveSynth(ctx, out)
  }
  noteOn = (p: number, v: number) => this.synth.noteOn(p, v)
  noteOff = (p: number) => this.synth.noteOff(p)
  trigger = (p: number, v: number, t: number, d: number) => this.synth.trigger(p, v, t, d)
  setSustain = (on: boolean) => this.synth.setSustain(on)
  allNotesOff = () => this.synth.allNotesOff()
  stopTriggered = () => this.synth.stopTriggered()
}

class DrumInstrument implements Instrument {
  kit: DrumTrack
  private readonly ctx: BaseAudioContext
  private readonly out: AudioNode
  constructor(ctx: BaseAudioContext, out: AudioNode, kit: DrumTrack) {
    this.ctx = ctx
    this.out = out
    this.kit = kit
  }
  trigger(pitch: number, velocity: number, time: number) {
    const row = this.kit.rows.find((r) => r.note === pitch)
    if (!row || row.muted || row.source.kind !== 'builtin') return // samples arrive in Milestone 5
    playDrum(this.ctx, this.out, row.source.voice, time, velocity * row.volume)
  }
  noteOn(pitch: number, velocity: number) {
    this.trigger(pitch, velocity, this.ctx.currentTime)
  }
  noteOff() {}
  setSustain() {}
  allNotesOff() {}
  stopTriggered() {}
}

type Slot = { kind: Track['kind']; channel: Channel; instrument: Instrument }

/** Keeps one instrument + channel per track, in step with the project. */
export class TrackRack {
  private readonly slots = new Map<string, Slot>()
  private readonly ctx: BaseAudioContext
  private readonly master: AudioNode

  constructor(ctx: BaseAudioContext, master: AudioNode) {
    this.ctx = ctx
    this.master = master
  }

  /** Creates, updates and removes track audio to match the project. Cheap to call on every change. */
  sync(project: Project) {
    const ids = new Set(project.tracks.map((t) => t.id))
    for (const [id, slot] of this.slots) {
      if (!ids.has(id)) {
        slot.instrument.allNotesOff()
        slot.instrument.stopTriggered()
        slot.channel.dispose()
        this.slots.delete(id)
      }
    }
    for (const track of project.tracks) {
      let slot = this.slots.get(track.id)
      if (!slot) {
        const channel = new Channel(this.ctx, this.master)
        const instrument =
          track.kind === 'synth' ? new SynthInstrument(this.ctx, channel.input) : new DrumInstrument(this.ctx, channel.input, track)
        slot = { kind: track.kind, channel, instrument }
        this.slots.set(track.id, slot)
      }
      if (track.kind === 'drum' && slot.instrument instanceof DrumInstrument) slot.instrument.kit = track
      slot.channel.setLevel(isAudible(project, track) ? track.volume : 0)
    }
  }

  instrument(trackId: string): Instrument | undefined {
    return this.slots.get(trackId)?.instrument
  }

  onMeter(trackId: string, l: MeterListener): () => void {
    return this.slots.get(trackId)?.channel.onMeter(l) ?? (() => {})
  }

  stopTriggered() {
    for (const s of this.slots.values()) s.instrument.stopTriggered()
  }

  dispose() {
    for (const s of this.slots.values()) s.channel.dispose()
    this.slots.clear()
  }
}
