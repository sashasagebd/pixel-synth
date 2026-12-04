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

import { type DrumRow, type DrumTrack, type InputTrack, type Project, samplePlayback, type Track } from '../state/project'
import { panGains } from '../state/mix'
import { isAudible, trackSampleIds } from '../state/tracks'
import { EQ_HIGH_HZ, EQ_LOW_HZ, EQ_MID_Q, type Eq, type Sends, type SynthParams } from '../state/sound'
import { playDrum } from './drums'
import type { MeterReading } from './engine'
import type { SharedFx } from './fx'
import type { RecorderCommand, RecorderResult } from './worklets/recorder.worklet'
import type { SampleBank } from './sampleBank'
import { inputDevice } from './inputDevice'
import { driveCurve, SubtractiveSynth } from './synth'
import type { Grid } from './lfo'
import { type AutoTarget, Knobbed } from './automation'
import { holdAt } from './hold'

type MeterListener = (r: MeterReading) => void
const SMOOTH = 0.01 // s, for volume/mute changes without clicks

export class Channel {
  /** Where the instrument plays into: the EQ, then the fader. */
  readonly input: BiquadFilterNode
  private readonly eqMid: BiquadFilterNode
  private readonly eqHigh: BiquadFilterNode
  private readonly fader: GainNode
  /** Mute and solo, apart from the fader so a volume lane doesn't unmute a track. */
  private readonly audible: GainNode
  private readonly knobs: Record<string, Knobbed[]>
  private readonly panKnobs: [Knobbed, Knobbed]
  private readonly meter: AudioWorkletNode
  private readonly listeners = new Set<MeterListener>()
  private readonly ctx: BaseAudioContext

  private readonly delaySend: GainNode
  private readonly reverbSend: GainNode
  /** Pan: the signal made stereo, then a gain per side (see panGains). */
  private readonly panner: GainNode
  private readonly panLeft: GainNode
  private readonly panRight: GainNode
  private readonly panOut: ChannelMergerNode

  constructor(ctx: BaseAudioContext, master: AudioNode, fx: SharedFx) {
    this.ctx = ctx
    // EQ (Milestone 16): low shelf, movable mid, high shelf; flat (0 dB) is transparent.
    this.input = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: EQ_LOW_HZ, gain: 0 })
    this.eqMid = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1000, Q: EQ_MID_Q, gain: 0 })
    this.eqHigh = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: EQ_HIGH_HZ, gain: 0 })
    this.fader = new GainNode(ctx, { gain: 0 })
    this.audible = new GainNode(ctx, { gain: 0 })
    this.input.connect(this.eqMid).connect(this.eqHigh).connect(this.fader).connect(this.audible)
    // Fader, then pan, then out: to the master and the sends. The browser's own
    // panner turns mono tracks down 3 dB at the centre; this keeps the centre at
    // the track's level (mono becomes equal left and right; stereo stays stereo)
    // and pans with constant power.
    this.panner = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
    this.panLeft = new GainNode(ctx, { gain: 1 })
    this.panRight = new GainNode(ctx, { gain: 1 })
    this.panOut = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
    this.audible.connect(this.panner).connect(split)
    split.connect(this.panLeft, 0).connect(this.panOut, 0, 0)
    split.connect(this.panRight, 1).connect(this.panOut, 0, 1)
    this.panOut.connect(master)
    // Post-fader, post-pan sends: muting or turning down a track also quiets
    // its echoes, and they come from where the track is panned.
    this.delaySend = new GainNode(ctx, { gain: 0 })
    this.reverbSend = new GainNode(ctx, { gain: 0 })
    this.panOut.connect(this.delaySend).connect(fx.delayIn)
    this.panOut.connect(this.reverbSend).connect(fx.reverbIn)
    this.meter = new AudioWorkletNode(ctx, 'meter', { numberOfOutputs: 0 })
    this.meter.port.onmessage = (e: MessageEvent<MeterReading>) => {
      for (const l of this.listeners) l(e.data)
    }
    this.panOut.connect(this.meter)

    // Settings that automation lanes (Milestone 20) can take over from their knobs.
    const k = (param: AudioParam) => new Knobbed(ctx, param, SMOOTH)
    this.panKnobs = [k(this.panLeft.gain), k(this.panRight.gain)]
    this.knobs = {
      volume: [k(this.fader.gain)],
      pan: this.panKnobs,
      'send.delay': [k(this.delaySend.gain)],
      'send.reverb': [k(this.reverbSend.gain)],
      'eq.low': [k(this.input.gain)],
      'eq.mid': [k(this.eqMid.gain)],
      'eq.midFreq': [k(this.eqMid.frequency)],
      'eq.high': [k(this.eqHigh.gain)],
    }
  }

  setLevel(volume: number, audible: boolean) {
    this.knobs.volume[0].set(volume)
    this.audible.gain.setTargetAtTime(audible ? 1 : 0, this.ctx.currentTime, SMOOTH)
  }

  setEq(eq: Eq) {
    this.knobs['eq.low'][0].set(eq.low)
    this.knobs['eq.mid'][0].set(eq.mid)
    this.knobs['eq.midFreq'][0].set(eq.midFreq)
    this.knobs['eq.high'][0].set(eq.high)
  }

  setPan(pan: number) {
    const { left, right } = panGains(pan)
    this.panKnobs[0].set(left)
    this.panKnobs[1].set(right)
  }

  setSends(sends: Sends) {
    this.knobs['send.delay'][0].set(sends.delay)
    this.knobs['send.reverb'][0].set(sends.reverb)
  }

  /** A lane's way into this channel: volume, pan, sends or EQ (values as the project stores them). */
  autoTarget(key: string): AutoTarget | null {
    const knobs = this.knobs[key]
    if (!knobs) return null
    const map =
      key === 'pan'
        ? (v: number) => {
            const g = panGains(v)
            return [g.left, g.right]
          }
        : (v: number) => [v]
    return {
      kind: 'ramp',
      params: knobs.map((x) => x.param),
      map,
      take: () => knobs.forEach((x) => x.take()),
      release: () => knobs.forEach((x) => x.release()),
    }
  }

  onMeter(l: MeterListener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  dispose() {
    this.input.disconnect()
    this.eqMid.disconnect()
    this.eqHigh.disconnect()
    this.fader.disconnect()
    this.panner.disconnect()
    this.panOut.disconnect()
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
  /** `glide`: mono synths glide in from the previous note instead of restarting. Others ignore it. */
  /** `sound`: a synth note's settings when automation changes them (others ignore it). */
  trigger(pitch: number, velocity: number, time: number, duration: number, glide?: boolean, sound?: SynthParams): void
  setSustain(on: boolean): void
  allNotesOff(): void
  stopTriggered(): void
}

class SynthInstrument implements Instrument {
  readonly synth: SubtractiveSynth
  params: SynthParams
  constructor(ctx: BaseAudioContext, out: AudioNode, params: SynthParams, bank: SampleBank) {
    this.params = params
    this.synth = new SubtractiveSynth(ctx, out, params, (id) => (id ? bank.get(id) : undefined))
  }
  setParams(p: SynthParams) {
    if (p === this.params) return
    this.params = p
    this.synth.setParams(p)
  }
  noteOn = (p: number, v: number) => this.synth.noteOn(p, v)
  noteOff = (p: number) => this.synth.noteOff(p)
  trigger = (p: number, v: number, t: number, d: number, glide = false, sound?: SynthParams) => this.synth.trigger(p, v, t, d, glide, sound)
  setSustain = (on: boolean) => this.synth.setSustain(on)
  allNotesOff = () => this.synth.allNotesOff()
  stopTriggered = () => this.synth.stopTriggered()
  setGrid = (g: Grid) => this.synth.setGrid(g)
  dispose = () => this.synth.dispose()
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
    holdAt(hit.gain.gain, time, { value: hit.gain.gain.value })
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

export type InputStatus =
  | { state: 'off' } // audio not started or track removed
  | { state: 'opening' }
  | { state: 'on'; label: string; latency: number | null } // latency: the input's own, in seconds, if the browser says
  | { state: 'error'; message: string }

/**
 * Live input (guitar, mic): the chosen device with the browser's call-style
 * processing turned off, through level, mono/stereo and drive. The meter is
 * before the monitor switch, so the level shows even when monitoring is off.
 *
 *   device -> level -> mono|stereo -> drive -> meter
 *                                            -> monitor (0/1) -> channel
 */
export class InputInstrument implements Instrument {
  private readonly ctx: BaseAudioContext
  private readonly level: GainNode
  private readonly mono: GainNode
  private readonly shaper: WaveShaperNode
  private readonly monitorGain: GainNode
  private readonly meter: AudioWorkletNode
  /** Records takes of the input after drive (Milestone 9); see recorder.worklet.ts. */
  private readonly recorder: AudioWorkletNode
  private take: { resolve: (channels: Float32Array[] | null) => void } | null = null
  private readonly meterListeners = new Set<MeterListener>()
  private readonly statusListeners = new Set<(s: InputStatus) => void>()
  private readonly unsubscribeDevice: () => void
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private openedDevice: string | null = null
  private drive = -1
  private stereo: boolean | null = null
  private disposed = false
  status: InputStatus = { state: 'opening' }

  constructor(ctx: BaseAudioContext, out: AudioNode, track: InputTrack) {
    this.ctx = ctx
    this.level = new GainNode(ctx)
    // Mixing to one channel and back to two centres a guitar that arrives on the left only.
    this.mono = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    this.shaper = new WaveShaperNode(ctx, { oversample: '2x' })
    this.monitorGain = new GainNode(ctx, { gain: 0 })
    this.meter = new AudioWorkletNode(ctx, 'meter', { numberOfOutputs: 0 })
    this.meter.port.onmessage = (e: MessageEvent<MeterReading>) => this.meterListeners.forEach((l) => l(e.data))
    this.recorder = new AudioWorkletNode(ctx, 'recorder', {
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    })
    this.recorder.port.onmessage = (e: MessageEvent<RecorderResult>) => {
      const take = this.take
      this.take = null
      take?.resolve(e.data.channels)
    }
    this.mono.connect(this.shaper)
    this.shaper.connect(this.meter)
    this.shaper.connect(this.recorder)
    this.shaper.connect(this.monitorGain).connect(out)
    this.update(track)
    this.unsubscribeDevice = inputDevice.subscribe(() => void this.open())
    void this.open()
  }

  update(track: InputTrack) {
    const now = this.ctx.currentTime
    this.level.gain.setTargetAtTime(track.gain, now, 0.01)
    this.monitorGain.gain.setTargetAtTime(track.monitor ? 1 : 0, now, 0.01)
    if (track.stereo !== this.stereo) {
      this.stereo = track.stereo
      this.level.disconnect()
      this.level.connect(track.stereo ? this.shaper : this.mono)
    }
    if (track.drive !== this.drive) {
      this.drive = track.drive
      this.shaper.curve = driveCurve(track.drive)
    }
  }

  /** Opens (or re-opens) the selected device. */
  private async open() {
    const deviceId = inputDevice.get()
    if (deviceId === this.openedDevice && this.stream) return
    this.close()
    this.setStatus({ state: 'opening' })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId === 'default' ? undefined : { exact: deviceId },
          // Made for calls; they pump, gate and smear an instrument's sound.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
        },
      })
      if (this.disposed) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      this.openedDevice = deviceId
      this.source = new MediaStreamAudioSourceNode(this.ctx as AudioContext, { mediaStream: stream })
      this.source.connect(this.level)
      const t = stream.getAudioTracks()[0]
      const settings = t?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined
      this.setStatus({ state: 'on', label: t?.label || 'Input', latency: settings?.latency ?? null })
      t?.addEventListener('ended', () => this.setStatus({ state: 'error', message: 'The input device was disconnected.' }))
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      const message =
        name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow it in the site settings, then pick the device again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'That input device is not available. Pick another one.'
            : `Couldn't open the input (${name || String(err)}).`
      this.setStatus({ state: 'error', message })
    }
  }

  private close() {
    this.source?.disconnect()
    this.source = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.openedDevice = null
  }

  private setStatus(s: InputStatus) {
    this.status = s
    this.statusListeners.forEach((l) => l(s))
  }

  onStatus(l: (s: InputStatus) => void): () => void {
    this.statusListeners.add(l)
    l(this.status)
    return () => this.statusListeners.delete(l)
  }

  onMeter(l: MeterListener): () => void {
    this.meterListeners.add(l)
    return () => this.meterListeners.delete(l)
  }

  /**
   * Records the input (after level, mono/stereo and drive; no effects).
   * `from`/`to` are absolute audio frames; null `from` starts now and null
   * `to` records until stopRecording(). Resolves with the audio, or null if
   * cancelled. One take at a time: starting another cancels this one.
   */
  record(from: number | null, to: number | null, channels: 1 | 2, maxFrames: number): Promise<Float32Array[] | null> {
    this.cancelRecording()
    return new Promise((resolve) => {
      this.take = { resolve }
      this.send({ type: 'start', from, to, channels, maxFrames })
    })
  }

  /** Ends a take now (free takes); the promise from record() resolves with it. */
  stopRecording() {
    if (this.take) this.send({ type: 'stop' })
  }

  cancelRecording() {
    if (!this.take) return
    this.send({ type: 'cancel' })
    this.take.resolve(null)
    this.take = null
  }

  get isStereo(): boolean {
    return this.stereo === true
  }

  private send(m: RecorderCommand) {
    this.recorder.port.postMessage(m)
  }

  dispose() {
    this.cancelRecording()
    this.recorder.port.onmessage = null
    this.recorder.disconnect()
    this.disposed = true
    this.unsubscribeDevice()
    this.close()
    this.meter.port.onmessage = null
    this.meter.disconnect()
    this.shaper.disconnect()
    this.setStatus({ state: 'off' })
  }

  // Inputs aren't played with notes.
  noteOn() {}
  noteOff() {}
  trigger() {}
  setSustain() {}
  allNotesOff() {}
  stopTriggered() {}
}

/** Samples to keep decoded: what kits and samplers play now. */
function usedSamples(project: Project): Set<string> {
  return new Set(project.tracks.flatMap((t) => trackSampleIds(t, false)))
}

type Slot = { kind: Track['kind']; channel: Channel; instrument: Instrument }

/** Keeps one instrument + channel per track, in step with the project. */
export class TrackRack {
  private readonly slots = new Map<string, Slot>()
  private readonly ctx: BaseAudioContext
  private readonly master: AudioNode
  private readonly fx: SharedFx
  readonly bank: SampleBank
  /** Where the bars are, for synced LFOs: tick 0's audio time (set by playback) and the tempo. */
  private grid: Grid = { time0: 0, bpm: 120 }

  constructor(ctx: BaseAudioContext, master: AudioNode, fx: SharedFx, bank: SampleBank) {
    this.ctx = ctx
    this.master = master
    this.fx = fx
    this.bank = bank
  }

  /** Creates, updates and removes track audio to match the project. Cheap to call on every change. */
  sync(project: Project) {
    if (project.bpm !== this.grid.bpm) this.grid = { ...this.grid, bpm: project.bpm }
    // Decode samples that kits use (in the background); free ones no longer used.
    const used = usedSamples(project)
    for (const id of used) void this.bank.load(id)
    this.bank.keepOnly(used)

    const ids = new Set(project.tracks.map((t) => t.id))
    for (const [id, slot] of this.slots) {
      if (!ids.has(id)) {
        slot.instrument.allNotesOff()
        slot.instrument.stopTriggered()
        if (slot.instrument instanceof InputInstrument || slot.instrument instanceof SynthInstrument) slot.instrument.dispose()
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
            ? new SynthInstrument(this.ctx, channel.input, track.synth, this.bank)
            : track.kind === 'input'
              ? new InputInstrument(this.ctx, channel.input, track)
              : new DrumInstrument(this.ctx, channel.input, track, this.bank)
        slot = { kind: track.kind, channel, instrument }
        this.slots.set(track.id, slot)
      }
      if (track.kind === 'drum' && slot.instrument instanceof DrumInstrument) slot.instrument.kit = track
      if (track.kind === 'synth' && slot.instrument instanceof SynthInstrument) {
        slot.instrument.setGrid(this.grid)
        slot.instrument.setParams(track.synth)
      }
      if (track.kind === 'input' && slot.instrument instanceof InputInstrument) slot.instrument.update(track)
      slot.channel.setLevel(track.volume, isAudible(project, track))
      slot.channel.setSends(track.sends)
      slot.channel.setPan(track.pan)
      slot.channel.setEq(track.eq)
    }
  }

  /**
   * Resolves once every sample the project uses is decoded (or found missing).
   * Play waits for this, otherwise hits before decoding finishes are silent.
   */
  async samplesReady(project: Project): Promise<void> {
    await Promise.all([...usedSamples(project)].map((id) => this.bank.load(id)))
  }

  instrument(trackId: string): Instrument | undefined {
    return this.slots.get(trackId)?.instrument
  }

  channel(trackId: string): Channel | undefined {
    return this.slots.get(trackId)?.channel
  }

  /** A synth track's synth, for automation. */
  synth(trackId: string): SubtractiveSynth | undefined {
    const inst = this.slots.get(trackId)?.instrument
    return inst instanceof SynthInstrument ? inst.synth : undefined
  }

  /** Level meter for a track. For the input, it's before monitoring, so it moves even with MONITOR off. */
  onMeter(trackId: string, l: MeterListener): () => void {
    const slot = this.slots.get(trackId)
    if (slot?.instrument instanceof InputInstrument) return slot.instrument.onMeter(l)
    return slot?.channel.onMeter(l) ?? (() => {})
  }

  /** Status of the live input (opening, on, error), for the input track's windows. */
  onInputStatus(trackId: string, l: (s: InputStatus) => void): () => void {
    const inst = this.slots.get(trackId)?.instrument
    if (inst instanceof InputInstrument) return inst.onStatus(l)
    l({ state: 'off' })
    return () => {}
  }

  stopTriggered() {
    for (const s of this.slots.values()) s.instrument.stopTriggered()
  }

  /** Playback started or the tempo changed: synced LFOs line up with the bars from tick 0 at `time0`. */
  setGrid(time0: number, bpm: number) {
    this.grid = { time0, bpm }
    for (const s of this.slots.values()) if (s.instrument instanceof SynthInstrument) s.instrument.setGrid(this.grid)
  }

  dispose() {
    for (const s of this.slots.values()) {
      if (s.instrument instanceof InputInstrument) s.instrument.dispose()
      s.channel.dispose()
    }
    this.slots.clear()
  }
}
