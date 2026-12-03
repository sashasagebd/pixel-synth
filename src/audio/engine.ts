import meterWorkletUrl from './worklets/meter.worklet.ts?worker&url'
import recorderWorkletUrl from './worklets/recorder.worklet.ts?worker&url'
import type { Project } from '../state/project'
import { SharedFx } from './fx'
import { SampleBank } from './sampleBank'
import { TrackRack } from './tracks'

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

  private constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.master = new GainNode(ctx, { gain: 0.8 })
    this.master.connect(ctx.destination)
    this.fx = new SharedFx(ctx, this.master)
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
    this.master.gain.setTargetAtTime(project.master, this.ctx.currentTime, 0.01)
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  static async create(latencyHint: AudioContextLatencyCategory | number = 'interactive'): Promise<AudioEngine> {
    const ctx = new AudioContext({ latencyHint })
    const engine = new AudioEngine(ctx)
    await engine.initMeter()
    engine.tracks = new TrackRack(ctx, engine.master, engine.fx, new SampleBank(ctx))
    await ctx.resume()
    return engine
  }

  private async initMeter() {
    await Promise.all([this.ctx.audioWorklet.addModule(meterWorkletUrl), this.ctx.audioWorklet.addModule(recorderWorkletUrl)])
    const node = new AudioWorkletNode(this.ctx, 'meter', {
      numberOfOutputs: 0,
    })
    node.port.onmessage = (e: MessageEvent<MeterReading>) => {
      for (const l of this.meterListeners) l(e.data)
    }
    this.master.connect(node)
    this.meterNode = node
  }

  onMasterMeter(listener: MeterListener): () => void {
    this.meterListeners.add(listener)
    return () => this.meterListeners.delete(listener)
  }

  async dispose() {
    this.tracks?.dispose()
    this.meterNode?.disconnect()
    this.meterListeners.clear()
    await this.ctx.close()
  }
}
