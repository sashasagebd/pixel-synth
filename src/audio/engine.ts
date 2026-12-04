import meterWorkletUrl from './worklets/meter.worklet.ts?worker&url'
import recorderWorkletUrl from './worklets/recorder.worklet.ts?worker&url'
import limiterWorkletUrl from './worklets/limiter.worklet.ts?worker&url'
import type { Project } from '../state/project'
import { SharedFx } from './fx'
import { SampleBank } from './sampleBank'
import { TrackRack } from './tracks'
import { Automator, Knobbed, resolver } from './automation'

export type MeterReading = { peak: number; rms: number }
type MeterListener = (reading: MeterReading) => void

/**
 * Owns the AudioContext, the master bus, and per-track audio (`tracks`). The
 * engine is the source of truth for playback timing; UI code reads from it
 * but never drives the audio clock.
 */
export class AudioEngine {
  readonly ctx: AudioContext
  readonly master: GainNode
  /** Instruments and channel strips, one per track. Created once the meter module is loaded. */
  tracks!: TrackRack
  /** Shared delay and reverb, fed by per-track sends. */
  readonly fx: SharedFx
  private meterNode: AudioWorkletNode | null = null
  private meterListeners = new Set<MeterListener>()
  /** Master limiter (Milestone 16), between the master fader and the speakers. */
  private limiter: AudioWorkletNode | null = null
  private limiterOn = true
  private limitListeners = new Set<(reduction: number) => void>()
  /** The master level, which a MASTER lane can take over. */
  private readonly masterKnob: Knobbed
  /** Automation lanes (Milestone 20), booked by the scheduler while SONG plays. */
  automation!: Automator

  private constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.master = new GainNode(ctx, { gain: 0.8 })
    this.master.connect(ctx.destination)
    this.fx = new SharedFx(ctx, this.master)
    this.masterKnob = new Knobbed(ctx, this.master.gain)
  }

  private previewing: AudioBufferSourceNode | null = null

  /**
   * Plays a library sample once on the master, stopping any preview already
   * playing. Resolves when it finishes or is stopped; false if it couldn't play.
   */
  async previewSample(id: string): Promise<boolean> {
    this.stopPreview()
    const buffer = await this.tracks.bank.load(id)
    if (!buffer) return false
    const src = new AudioBufferSourceNode(this.ctx, { buffer })
    src.connect(this.master)
    this.previewing = src
    return new Promise((resolve) => {
      src.onended = () => {
        src.disconnect()
        if (this.previewing === src) this.previewing = null
        resolve(true)
      }
      src.start()
    })
  }

  stopPreview() {
    this.previewing?.stop()
    this.previewing = null
  }

  /** Brings all audio in line with the project (tracks, sounds, mix, effects). Cheap; call on every change. */
  sync(project: Project) {
    this.tracks.sync(project)
    this.fx.sync(project.fx, project.bpm)
    this.masterKnob.set(project.master)
    if (project.limiter !== this.limiterOn) {
      this.limiterOn = project.limiter
      this.limiter?.port.postMessage({ enabled: project.limiter })
    }
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  static async create(latencyHint: AudioContextLatencyCategory | number = 'interactive'): Promise<AudioEngine> {
    const ctx = new AudioContext({ latencyHint })
    const engine = new AudioEngine(ctx)
    await engine.initMeter()
    engine.tracks = new TrackRack(ctx, engine.master, engine.fx, new SampleBank(ctx))
    engine.automation = new Automator(resolver(engine.tracks, engine.fx, engine.masterKnob), () => ctx.currentTime)
    await ctx.resume()
    return engine
  }

  private async initMeter() {
    await Promise.all([meterWorkletUrl, recorderWorkletUrl, limiterWorkletUrl].map((url) => this.ctx.audioWorklet.addModule(url)))
    const limiter = createLimiter(this.ctx)
    limiter.port.onmessage = (e: MessageEvent<{ reduction: number }>) => {
      for (const l of this.limitListeners) l(e.data.reduction)
    }
    this.master.disconnect()
    this.master.connect(limiter).connect(this.ctx.destination)
    this.limiter = limiter
    const node = new AudioWorkletNode(this.ctx, 'meter', {
      numberOfOutputs: 0,
    })
    node.port.onmessage = (e: MessageEvent<MeterReading>) => {
      for (const l of this.meterListeners) l(e.data)
    }
    limiter.connect(node) // the master meter shows what reaches the speakers
    this.meterNode = node
  }

  /** The limiter's largest turn-down every ~50 ms, as a factor (1 = none), for the LIMIT light. */
  onLimit(listener: (reduction: number) => void): () => void {
    this.limitListeners.add(listener)
    return () => this.limitListeners.delete(listener)
  }

  onMasterMeter(listener: MeterListener): () => void {
    this.meterListeners.add(listener)
    return () => this.meterListeners.delete(listener)
  }

  async dispose() {
    this.tracks?.dispose()
    this.meterNode?.disconnect()
    this.meterListeners.clear()
    this.limitListeners.clear()
    await this.ctx.close()
  }
}

/** The master limiter node (its module must be loaded); stereo in, stereo out. */
export function createLimiter(ctx: BaseAudioContext, enabled = true): AudioWorkletNode {
  return new AudioWorkletNode(ctx, 'limiter', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    processorOptions: { enabled },
  })
}

export { limiterWorkletUrl }
