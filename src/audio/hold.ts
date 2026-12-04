/**
 * Freezing an AudioParam at a moment (Milestone 24: other browsers).
 * Chrome and Safari have `cancelAndHoldAtTime`; Firefox doesn't, so there the
 * value the param will have at that moment is given (`at`) and set instead,
 * ramping to it if an attack ramp is still running then. Without `at` (the
 * param is being taken over now), Firefox just drops what's booked after it.
 */

export type HoldValue = { value: number; ramp?: 'linear' | 'exp' }

const native = typeof AudioParam !== 'undefined' && typeof AudioParam.prototype.cancelAndHoldAtTime === 'function'

export function holdAt(param: AudioParam, time: number, at?: HoldValue) {
  if (native) {
    param.cancelAndHoldAtTime(time)
    return
  }
  param.cancelScheduledValues(time)
  if (!at) return
  if (at.ramp === 'exp') param.exponentialRampToValueAtTime(Math.max(1e-4, at.value), time)
  else if (at.ramp === 'linear') param.linearRampToValueAtTime(at.value, time)
  else param.setValueAtTime(at.value, time)
}

/**
 * An attack (a ramp from `from` at `start` to `peak` at `attackEnd`), then a
 * decay towards `sustain` (time constant `decay / 3`), as the synth books its
 * envelopes. Pure, so it's tested on its own.
 */
export type EnvelopeShape = { start: number; from: number; attackEnd: number; peak: number; sustain: number; decay: number; exp?: boolean }

/** The envelope's value at `t` (before any release), and whether its attack is still ramping then. */
export function envelopeAt(s: EnvelopeShape, t: number): HoldValue {
  if (t <= s.start) return { value: s.from }
  if (t < s.attackEnd) {
    const f = (t - s.start) / (s.attackEnd - s.start)
    const value = s.exp ? Math.max(1e-4, s.from) * (Math.max(1e-4, s.peak) / Math.max(1e-4, s.from)) ** f : s.from + (s.peak - s.from) * f
    return { value, ramp: s.exp ? 'exp' : 'linear' }
  }
  return { value: s.sustain + (s.peak - s.sustain) * Math.exp(-(t - s.attackEnd) / (s.decay / 3)) }
}
