/**
 * Shared effects: one delay and one reverb on the master bus. Tracks feed
 * them through per-track send levels, so the cost doesn't grow with the
 * number of tracks.
 *
 *   sends -> delayIn -> delay <-> feedback(tone)  -> master
 *   sends -> reverbIn -> convolver -> tone         -> master
 */

import type { FxSettings } from '../state/sound'
import { type AutoTarget, Knobbed } from './automation'

const SMOOTH = 0.02

/** A synthetic room: stereo noise with an exponential fade. */
function impulseResponse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.round(ctx.sampleRate * seconds))
  const ir = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: ctx.sampleRate })
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3
  }
  return ir
}

const delaySeconds = (steps: number, bpm: number) => Math.min(4, (steps * 60) / bpm / 4)

export class SharedFx {
  readonly delayIn: GainNode
  readonly reverbIn: GainNode
  private readonly delay: DelayNode
  private readonly feedback: GainNode
  private readonly delayTone: BiquadFilterNode
  private readonly convolver: ConvolverNode
  private readonly reverbTone: BiquadFilterNode
  private readonly ctx: BaseAudioContext
  private reverbDecay = 0
  /** Settings automation lanes (Milestone 20) can take over from the knobs. */
  private readonly knobs: Record<'delayTime' | 'delayFeedback' | 'delayTone' | 'reverbTone', Knobbed>
  /** The knob's SIZE, and a lane's while one holds it. */
  private decayKnob = 0
  private decayAuto: number | null = null

  constructor(ctx: BaseAudioContext, master: AudioNode) {
    this.ctx = ctx
    this.delayIn = new GainNode(ctx)
    this.delay = new DelayNode(ctx, { maxDelayTime: 4 })
    this.delayTone = new BiquadFilterNode(ctx, { type: 'lowpass' })
    this.feedback = new GainNode(ctx)
    this.delayIn.connect(this.delay)
    this.delay.connect(this.delayTone)
    this.delayTone.connect(this.feedback).connect(this.delay) // repeats get darker each time
    this.delayTone.connect(master)

    this.reverbIn = new GainNode(ctx)
    this.convolver = new ConvolverNode(ctx)
    this.reverbTone = new BiquadFilterNode(ctx, { type: 'lowpass' })
    this.reverbIn.connect(this.convolver).connect(this.reverbTone).connect(master)
    const k = (param: AudioParam) => new Knobbed(ctx, param, SMOOTH)
    this.knobs = {
      delayTime: k(this.delay.delayTime),
      delayFeedback: k(this.feedback.gain),
      delayTone: k(this.delayTone.frequency),
      reverbTone: k(this.reverbTone.frequency),
    }
  }

  /** Applies the project's effect settings; delay time follows the tempo. */
  sync(fx: FxSettings, bpm: number) {
    this.knobs.delayTime.set(delaySeconds(fx.delaySteps, bpm))
    this.knobs.delayFeedback.set(fx.delayFeedback)
    this.knobs.delayTone.set(fx.delayTone)
    this.knobs.reverbTone.set(fx.reverbTone)
    this.decayKnob = fx.reverbDecay
    this.setDecay(this.decayAuto ?? fx.reverbDecay)
  }

  /** Rebuilding the room is the expensive part: only when its length changes (by 5% or more while a lane moves it). */
  private setDecay(seconds: number, coarse = false) {
    if (seconds === this.reverbDecay || (coarse && Math.abs(seconds / this.reverbDecay - 1) < 0.05)) return
    this.reverbDecay = seconds
    this.convolver.buffer = impulseResponse(this.ctx, seconds)
  }

  /** A lane's way into the effects (Milestone 20); `bpm` for the delay time in steps. */
  autoTarget(key: string, bpm: number): AutoTarget | null {
    if (key === 'reverbDecay') {
      // A new room cuts the old one's tail, so SIZE moves in steps of at least 5%.
      return {
        kind: 'step',
        set: (v) => {
          this.decayAuto = v
          this.setDecay(v, true)
        },
        take: () => {},
        release: () => {
          this.decayAuto = null
          this.setDecay(this.decayKnob)
        },
      }
    }
    if (key === 'delaySteps') {
      const knob = this.knobs.delayTime
      return {
        kind: 'step',
        set: (v, time) => knob.param.setTargetAtTime(delaySeconds(v, bpm), time, SMOOTH),
        timed: true,
        take: () => knob.take(),
        release: () => knob.release(),
      }
    }
    const knob = this.knobs[key as 'delayFeedback' | 'delayTone' | 'reverbTone'] as Knobbed | undefined
    if (!knob) return null
    return { kind: 'ramp', params: [knob.param], map: (v) => [v], take: () => knob.take(), release: () => knob.release() }
  }
}
