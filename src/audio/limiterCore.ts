/**
 * The master limiter's maths (Milestone 16), kept apart from the worklet so
 * it's tested on its own. It looks ahead about 1 ms (its only added delay):
 *
 * 1. Per frame, how far the loudest channel is above the ceiling (1 = not at all).
 * 2. Hold the largest of that over the look-ahead window, so the turn-down
 *    starts before a peak arrives.
 * 3. Release slowly back towards 1, so the level doesn't flutter.
 * 4. Average over the same window, so the gain moves smoothly (no clicks).
 *
 * The averaged turn-down is at least the peak's by the time the peak comes
 * out of the delay line, so the output never goes over the ceiling. Switched
 * off, the signal still runs through the same delay, so switching doesn't jump.
 */

export const LIMITER_CEILING = 10 ** (-0.3 / 20) // -0.3 dB
const LOOKAHEAD_S = 0.001
const RELEASE_S = 0.08

export class LimiterCore {
  enabled = true
  /** Frames of delay the limiter adds. */
  readonly latency: number
  private readonly window: number
  private readonly releaseCoef: number
  private readonly lines: Float32Array[]
  private readonly atten: Float32Array // step 1 per frame, for the hold
  private readonly rel: Float32Array // step 3 per frame, for the average
  private pos = 0
  private held = 1
  private heldAge = 0
  private released = 1
  private sum: number

  constructor(sampleRate: number, channels = 2) {
    this.window = Math.max(1, Math.round(sampleRate * LOOKAHEAD_S))
    this.latency = this.window - 1
    this.releaseCoef = Math.exp(-1 / (RELEASE_S * sampleRate))
    this.lines = Array.from({ length: channels }, () => new Float32Array(this.window))
    this.atten = new Float32Array(this.window).fill(1)
    this.rel = new Float32Array(this.window).fill(1)
    this.sum = this.window
  }

  /**
   * Limits `frames` frames from `input` into `output` (missing input
   * channels count as silence; a mono input feeds every output channel).
   * Returns the largest turn-down in this block, as a factor (1 = none).
   */
  process(input: readonly Float32Array[], output: Float32Array[], frames: number): number {
    const n = this.window
    let most = 1
    for (let i = 0; i < frames; i++) {
      // 1. How far over the ceiling this frame is.
      let peak = 0
      for (let c = 0; c < output.length; c++) {
        const v = Math.abs((input[c] ?? input[0])?.[i] ?? 0)
        if (v > peak) peak = v
      }
      const a = this.enabled && peak > LIMITER_CEILING ? peak / LIMITER_CEILING : 1

      // 2. Hold the largest over the window (recomputed only when the held one expires).
      const p = this.pos
      this.atten[p] = a
      if (a >= this.held) {
        this.held = a
        this.heldAge = 0
      } else if (++this.heldAge >= n) {
        this.held = 1
        this.heldAge = 0
        for (let k = 0; k < n; k++) {
          const age = (p - k + n) % n
          if (this.atten[age] > this.held) {
            this.held = this.atten[age]
            this.heldAge = k
          }
        }
      }

      // 3. Release towards 1.
      this.released = Math.max(this.held, 1 + (this.released - 1) * this.releaseCoef)

      // 4. Average over the window.
      this.sum += this.released - this.rel[p]
      this.rel[p] = this.released
      const gain = n / Math.max(n, this.sum) // 1 / average, never above 1
      if (1 / gain > most) most = 1 / gain

      // Delay line: what comes out is `latency` frames old.
      const out = (p + 1) % n
      for (let c = 0; c < output.length; c++) {
        const line = this.lines[c] ?? this.lines[0]
        line[p] = (input[c] ?? input[0])?.[i] ?? 0
        const v = line[out] * gain
        // A last guard against rounding; off, the signal passes as it is (and may clip).
        output[c][i] = !this.enabled ? v : v > LIMITER_CEILING ? LIMITER_CEILING : v < -LIMITER_CEILING ? -LIMITER_CEILING : v
      }
      this.pos = out
    }
    // Keep the running sum from drifting.
    this.sum = this.rel.reduce((s, v) => s + v, 0)
    return most
  }
}
