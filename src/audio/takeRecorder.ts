/**
 * Records takes of the live input (Milestone 9): FREE (REC to STOP) or IN
 * TIME (1-bar count-in with clicks, then exactly 1, 2 or 4 bars that line up
 * with the loop). Everything is booked ahead on the audio clock; the UI only
 * reads state. One take at a time; it keeps going if its window is closed.
 */

import { BAR_TICKS, PPQ } from '../state/project'
import type { AudioEngine } from './engine'
import { MAX_FREE_SECONDS, planTake, type TakeBars, type TakePlan, takeFrames } from './recordPlan'
import { InputInstrument } from './tracks'

export type Take = {
  channels: Float32Array[]
  sampleRate: number
  seconds: number
  /** In-time takes: their length in bars. Free takes: null. */
  bars: TakeBars | null
}

export type TakeState =
  | { phase: 'idle' }
  /** In time: count-in, waiting for the right bar, or recording (read the transport's tick to tell). */
  | { phase: 'time'; plan: TakePlan; bars: TakeBars }
  | { phase: 'free'; startedAt: number }
  | { phase: 'done'; take: Take }
  | { phase: 'error'; message: string }

/** What the recorder needs from the transport (implemented by App around the Scheduler). */
export type TransportLink = {
  isPlaying: () => boolean
  /** Raw position in ticks (negative during a count-in from stopped). */
  tick: () => number
  timeOf: (tick: number) => number
  /** Starts playback at `fromTick` (below 0: count-in before bar 1). */
  start: (fromTick: number) => Promise<void>
  /** Does the transport click this beat already (a count-in before bar 1, or CLICK on)? */
  clicks: (tick: number) => boolean
}

const CLICK_S = 0.03

export class TakeRecorder {
  private state: TakeState = { phase: 'idle' }
  private readonly listeners = new Set<() => void>()
  private clicks: OscillatorNode[] = []
  private readonly engine: AudioEngine
  private readonly transport: TransportLink
  private readonly inputTrackId: () => string | undefined

  constructor(engine: AudioEngine, transport: TransportLink, inputTrackId: () => string | undefined) {
    this.engine = engine
    this.transport = transport
    this.inputTrackId = inputTrackId
  }

  get current(): TakeState {
    return this.state
  }

  /** True while a take is armed or recording (one take at a time). */
  get busy(): boolean {
    return this.state.phase === 'time' || this.state.phase === 'free'
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  tick(): number {
    return this.transport.tick()
  }

  private set(s: TakeState) {
    this.state = s
    this.listeners.forEach((l) => l())
  }

  private input(): InputInstrument | null {
    const id = this.inputTrackId()
    const inst = id ? this.engine.tracks.instrument(id) : undefined
    return inst instanceof InputInstrument && inst.status.state === 'on' ? inst : null
  }

  /** The delay from a scheduled sound to your playing reaching the recorder (see the input window). */
  private latency(input: InputInstrument): number {
    const { ctx } = this.engine
    const inputLatency = input.status.state === 'on' ? (input.status.latency ?? 0) : 0
    return (ctx.baseLatency ?? 0) + (ctx.outputLatency ?? 0) + inputLatency
  }

  /** FREE: records from now until stop(), or the 2-minute limit. The transport is left alone. */
  startFree() {
    if (this.busy) return
    const input = this.input()
    if (!input) return this.set({ phase: 'error', message: 'The input is not on. Pick a device and allow access first.' })
    const { ctx } = this.engine
    const recording = input.record(null, null, input.isStereo ? 2 : 1, Math.round(MAX_FREE_SECONDS * ctx.sampleRate))
    this.set({ phase: 'free', startedAt: ctx.currentTime })
    void recording.then((channels) => this.finished(channels, null))
  }

  /** IN TIME: count-in, then exactly `bars` bars starting on a bar that lines up with the loop. */
  async startInTime(bars: TakeBars) {
    if (this.busy) return
    const input = this.input()
    if (!input) return this.set({ phase: 'error', message: 'The input is not on. Pick a device and allow access first.' })
    const playing = this.transport.isPlaying()
    const plan = planTake(bars, playing, this.transport.tick())
    this.set({ phase: 'time', plan, bars }) // shows COUNT-IN right away, even while the transport starts
    if (!playing) await this.transport.start(plan.countInTick)
    if (this.state.phase !== 'time' || this.state.plan !== plan) return // cancelled meanwhile

    const { ctx } = this.engine
    const { from, to } = takeFrames(this.transport.timeOf(plan.startTick), this.transport.timeOf(plan.endTick), this.latency(input), ctx.sampleRate)
    this.bookClicks(plan)
    const recording = input.record(from, to, input.isStereo ? 2 : 1, to - from)
    void recording.then((channels) => {
      if (this.state.phase === 'time' && this.state.plan === plan) this.finished(channels, bars)
    })
  }

  /** STOP for a free take (keeps it); for an in-time take, cancels it. */
  stop() {
    if (this.state.phase === 'free') this.input()?.stopRecording()
    else if (this.state.phase === 'time') this.cancel()
  }

  /** Drops an armed or running take without keeping anything. */
  cancel(message?: string) {
    this.stopClicks()
    this.input()?.cancelRecording()
    this.set(message ? { phase: 'error', message } : { phase: 'idle' })
  }

  /** Called when the transport stops: an in-time take can't finish without it. */
  transportStopped() {
    if (this.state.phase === 'time') this.cancel('Take cancelled: the loop was stopped before it finished.')
  }

  /** After the take was kept, put on a kit, or discarded; or to dismiss a message. */
  clear() {
    if (!this.busy) this.set({ phase: 'idle' })
  }

  private finished(channels: Float32Array[] | null, bars: TakeBars | null) {
    this.stopClicks()
    if (!channels) return // cancelled; state already set
    const sampleRate = this.engine.ctx.sampleRate
    const frames = channels[0]?.length ?? 0
    if (frames < sampleRate * 0.05) return this.set({ phase: 'error', message: 'The take was too short to keep. Try again.' })
    this.set({ phase: 'done', take: { channels, sampleRate, seconds: frames / sampleRate, bars } })
  }

  /** One click per beat of the count-in bar, higher on beat 1. Heard only, never recorded. */
  private bookClicks(plan: TakePlan) {
    const { ctx, master } = this.engine
    this.clicks = plan.clicks.filter((tick) => !this.transport.clicks(tick)).map((tick) => {
      const t = Math.max(ctx.currentTime, this.transport.timeOf(tick))
      const osc = new OscillatorNode(ctx, { type: 'square', frequency: tick % BAR_TICKS === 0 ? 1760 : 1320 })
      const env = new GainNode(ctx, { gain: 0 })
      env.gain.setValueAtTime(0.25, t)
      env.gain.exponentialRampToValueAtTime(0.001, t + CLICK_S)
      osc.connect(env).connect(master)
      osc.start(t)
      osc.stop(t + CLICK_S + 0.01)
      osc.onended = () => env.disconnect()
      return osc
    })
  }

  private stopClicks() {
    for (const c of this.clicks) {
      try {
        c.stop()
      } catch {
        // already stopped
      }
    }
    this.clicks = []
  }
}

/** Count-in beat (1..4) for a tick inside the count-in bar. */
export const countInBeat = (plan: TakePlan, tick: number) => Math.floor((tick - plan.countInTick) / PPQ) + 1
