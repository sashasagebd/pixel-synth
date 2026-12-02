/**
 * Shared effects: one delay and one reverb on the master bus. Tracks feed
 * them through per-track send levels, so the cost doesn't grow with the
 * number of tracks.
 *
 *   sends -> delayIn -> delay <-> feedback(tone)  -> master
 *   sends -> reverbIn -> convolver -> tone         -> master
 */

import type { FxSettings } from '../state/sound'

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
  }

  /** Applies the project's effect settings; delay time follows the tempo. */
  sync(fx: FxSettings, bpm: number) {
    const now = this.ctx.currentTime
    const stepSeconds = 60 / bpm / 4
    this.delay.delayTime.setTargetAtTime(Math.min(4, fx.delaySteps * stepSeconds), now, SMOOTH)
    this.feedback.gain.setTargetAtTime(fx.delayFeedback, now, SMOOTH)
    this.delayTone.frequency.setTargetAtTime(fx.delayTone, now, SMOOTH)
    this.reverbTone.frequency.setTargetAtTime(fx.reverbTone, now, SMOOTH)
    // Rebuilding the room is the expensive part: only when its length changes.
    if (fx.reverbDecay !== this.reverbDecay) {
      this.reverbDecay = fx.reverbDecay
      this.convolver.buffer = impulseResponse(this.ctx, fx.reverbDecay)
    }
  }
}
