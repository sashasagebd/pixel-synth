/**
 * Per-track audio: each track has an instrument feeding its own channel strip
 * (volume, mute/solo, level meter, effect sends) into the master bus.
 *
 *   instrument -> channel gain (volume x audible) -> meter
 *                                                 -> master
 *                                                 -> delay send  -> shared delay
 *                                                 -> reverb send -> shared reverb
 *
 * The channel strip is the mixer's unit: a future Mixer window adds controls
 * (pan, sends) here without touching instruments.
 */

import { type DrumRow, type DrumTrack, type Project, samplePlayback, type Track } from '../state/project'
import { isAudible } from '../state/tracks'
import type { Sends, SynthParams } from '../state/sound'
import { playDrum } from './drums'
import type { MeterReading } from './engine'
import type { SharedFx } from './fx'
import type { SampleBank } from './sampleBank'
import { SubtractiveSynth } from './synth'

type MeterListener = (r: MeterReading) => void
const SMOOTH = 0.01 // s, for volume/mute changes without clicks

export class Channel {
  readonly input: GainNode
  private readonly meter: AudioWorkletNode
  private readonly listeners = new Set<MeterListener>()
  private readonly ctx: BaseAudioContext

  private readonly delaySend: GainNode
  private readonly reverbSend: GainNode

  constructor(ctx: BaseAudioContext, master: AudioNode, fx: SharedFx) {
    this.ctx = ctx
    this.input = new GainNode(ctx, { gain: 0 })
    this.input.connect(master)
    // Post-fader sends: muting or turning down a track also quiets its echoes.
    this.delaySend = new GainNode(ctx, { gain: 0 })
    this.reverbSend = new GainNode(ctx, { gain: 0 })
    this.input.connect(this.delaySend).connect(fx.delayIn)
    this.input.connect(this.reverbSend).connect(fx.reverbIn)
    this.meter = new AudioWorkletNode(ctx, 'meter', { numberOfOutputs: 0 })
    this.meter.port.onmessage = (e: MessageEvent<MeterReading>) => {
      for (const l of this.listeners) l(e.data)
    }
    this.input.connect(this.meter)
  }

  setLevel(gain: number) {
    this.input.gain.setTargetAtTime(gain, this.ctx.currentTime, SMOOTH)
  }

  setSends(sends: Sends) {
    this.delaySend.gain.setTargetAtTime(sends.delay, this.ctx.currentTime, SMOOTH)
    this.reverbSend.gain.setTargetAtTime(sends.reverb, this.ctx.currentTime, SMOOTH)
  }

  onMeter(l: MeterListener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  dispose() {
    this.input.disconnect()
    this.delaySend.disconnect()
    this.reverbSend.disconnect()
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
  params: SynthParams
  constructor(ctx: BaseAudioContext, out: AudioNode, params: SynthParams) {
    this.params = params
    this.synth = new SubtractiveSynth(ctx, out, params)
  }
  setParams(p: SynthParams) {
    if (p === this.params) return
    this.params = p
    this.synth.setParams(p)
  }
  noteOn = (p: number, v: number) => this.synth.noteOn(p, v)
  noteOff = (p: number) => this.synth.noteOff(p)
  trigger = (p: number, v: number, t: number, d: number) => this.synth.trigger(p, v, t, d)
  setSustain = (on: boolean) => this.synth.setSustain(on)
  allNotesOff = () => this.synth.allNotesOff()
  stopTriggered = () => this.synth.stopTriggered()
}

/** Built-in drums are synthesized hot; samples play at their own level. */
const BUILTIN_LEVEL = 1
const CUT_FADE = 0.005 // s: a new hit on a row fades the previous one out this fast

class DrumInstrument implements Instrument {
  kit: DrumTrack
  private readonly ctx: BaseAudioContext
  private readonly out: AudioNode
  private readonly bank: SampleBank
  /** The last sample hit per row, so the next hit can cut it off. */
  private readonly lastHit = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>()
  /** Every sample hit still playing (or booked), so Stop can silence them. */
  private readonly active = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>()

  constructor(ctx: BaseAudioContext, out: AudioNode, kit: DrumTrack, bank: SampleBank) {
    this.ctx = ctx
    this.out = out
    this.kit = kit
    this.bank = bank
  }

  /** `duration` (seconds) is the note's length: gated sample rows stop there. */
  trigger(pitch: number, velocity: number, time: number, duration?: number) {
    const row = this.kit.rows.find((r) => r.note === pitch)
    if (!row || row.muted) return
    if (row.source.kind === 'builtin') playDrum(this.ctx, this.out, row.source.voice, time, velocity * row.volume * BUILTIN_LEVEL)
    else this.playSample(row, row.source.sampleId, velocity, time, row.gate ? duration : undefined)
  }

  /** Fades a hit out from `time` (used by cut-offs and gates). */
  private fadeOut(hit: { src: AudioBufferSourceNode; gain: GainNode }, time: number) {
    hit.gain.gain.cancelAndHoldAtTime(time)
    hit.gain.gain.setTargetAtTime(0, time, CUT_FADE)
    hit.src.stop(time + CUT_FADE * 6)
  }

  private playSample(row: DrumRow, sampleId: string, velocity: number, time: number, gate?: number) {
    const buffer = this.bank.get(sampleId, row.reverse)
    if (!buffer) return // still loading, or the sample was deleted
    const { offset, duration, rate } = samplePlayback(row, buffer.duration)

    const prev = this.lastHit.get(row.id)
    if (prev) this.fadeOut(prev, time)
    const gain = new GainNode(this.ctx, { gain: velocity * row.volume })
    const src = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: rate })
    src.connect(gain).connect(this.out)
    src.start(time, offset, duration)
    const hit = { src, gain }
    src.onended = () => {
      gain.disconnect()
      this.active.delete(hit)
      if (this.lastHit.get(row.id)?.src === src) this.lastHit.delete(row.id)
    }
    this.active.add(hit)
    this.lastHit.set(row.id, hit)
    if (gate !== undefined && gate < duration / rate) this.fadeOut(hit, time + gate)
  }
  noteOn(pitch: number, velocity: number) {
    this.trigger(pitch, velocity, this.ctx.currentTime)
  }
  /** From a keyboard: gated sample rows stop when the key is released. */
  noteOff(pitch: number) {
    const row = this.kit.rows.find((r) => r.note === pitch)
    const hit = row?.gate ? this.lastHit.get(row.id) : undefined
    if (hit) this.fadeOut(hit, this.ctx.currentTime)
  }
  setSustain() {}
  allNotesOff() {}
  /** Transport stop: fade out every sample hit, including ones booked a moment ahead. */
  stopTriggered() {
    const now = this.ctx.currentTime
    for (const hit of this.active) this.fadeOut(hit, now)
    this.active.clear()
    this.lastHit.clear()
  }
}

type Slot = { kind: Track['kind']; channel: Channel; instrument: Instrument }

/** Keeps one instrument + channel per track, in step with the project. */
export class TrackRack {
  private readonly slots = new Map<string, Slot>()
  private readonly ctx: BaseAudioContext
  private readonly master: AudioNode
  private readonly fx: SharedFx
  readonly bank: SampleBank

  constructor(ctx: BaseAudioContext, master: AudioNode, fx: SharedFx, bank: SampleBank) {
    this.ctx = ctx
    this.master = master
    this.fx = fx
    this.bank = bank
  }

  /** Creates, updates and removes track audio to match the project. Cheap to call on every change. */
  sync(project: Project) {
    // Decode samples that kits use (in the background); free ones no longer used.
    const used = new Set<string>()
    for (const t of project.tracks) {
      if (t.kind === 'drum') for (const r of t.rows) if (r.source.kind === 'sample') used.add(r.source.sampleId)
    }
    for (const id of used) void this.bank.load(id)
    this.bank.keepOnly(used)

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
        const channel = new Channel(this.ctx, this.master, this.fx)
        const instrument =
          track.kind === 'synth'
            ? new SynthInstrument(this.ctx, channel.input, track.synth)
            : new DrumInstrument(this.ctx, channel.input, track, this.bank)
        slot = { kind: track.kind, channel, instrument }
        this.slots.set(track.id, slot)
      }
      if (track.kind === 'drum' && slot.instrument instanceof DrumInstrument) slot.instrument.kit = track
      if (track.kind === 'synth' && slot.instrument instanceof SynthInstrument) slot.instrument.setParams(track.synth)
      slot.channel.setLevel(isAudible(project, track) ? track.volume : 0)
      slot.channel.setSends(track.sends)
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
