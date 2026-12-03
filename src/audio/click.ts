/**
 * The metronome click (Milestone 15; the sound of the Milestone 9 count-in):
 * a short square blip, higher on beat 1. Booked ahead on the audio clock by
 * the scheduler; never part of an export (offline renders don't use it).
 */

const CLICK_S = 0.03

export class Metronome {
  private readonly live = new Set<OscillatorNode>()
  private readonly ctx: BaseAudioContext
  private readonly out: AudioNode
  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx
    this.out = out
  }

  /** One click at `time`; `accent` for beat 1. */
  click(time: number, accent: boolean) {
    const t = Math.max(this.ctx.currentTime, time)
    const osc = new OscillatorNode(this.ctx, { type: 'square', frequency: accent ? 1760 : 1320 })
    const env = new GainNode(this.ctx, { gain: 0 })
    env.gain.setValueAtTime(0.25, t)
    env.gain.exponentialRampToValueAtTime(0.001, t + CLICK_S)
    osc.connect(env).connect(this.out)
    osc.start(t)
    osc.stop(t + CLICK_S + 0.01)
    this.live.add(osc)
    osc.onended = () => {
      env.disconnect()
      this.live.delete(osc)
    }
  }

  /** Silences clicks already booked (Stop, or a cancelled count-in). */
  stop() {
    for (const osc of this.live) {
      try {
        osc.stop()
      } catch {
        // not started yet or already stopped
      }
    }
    this.live.clear()
  }
}
