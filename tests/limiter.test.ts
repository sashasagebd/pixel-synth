import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIMITER_CEILING, LimiterCore } from '../src/audio/limiterCore.ts'

const SR = 48000
const BLOCK = 128

/** Runs a stereo signal through the limiter in 128-frame blocks; returns the output and the largest turn-down seen. */
function run(core: LimiterCore, left: Float32Array, right = left): { l: Float32Array; r: Float32Array; most: number } {
  const l = new Float32Array(left.length)
  const r = new Float32Array(left.length)
  let most = 1
  for (let i = 0; i < left.length; i += BLOCK) {
    const n = Math.min(BLOCK, left.length - i)
    const out = [l.subarray(i, i + n), r.subarray(i, i + n)]
    most = Math.max(most, core.process([left.subarray(i, i + n), right.subarray(i, i + n)], out, n))
  }
  return { l, r, most }
}

const sine = (seconds: number, freq: number, amp: (t: number) => number) =>
  Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => amp(i / SR) * Math.sin((2 * Math.PI * freq * i) / SR))
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

test('quiet signals pass unchanged, about 1 ms late', () => {
  const core = new LimiterCore(SR)
  assert.ok(core.latency > 30 && core.latency < 60, `latency ${core.latency} frames`)
  const x = sine(0.2, 220, () => 0.5)
  const { l, most } = run(core, x)
  assert.equal(most, 1)
  for (let i = 0; i < x.length - core.latency; i++) assert.ok(Math.abs(l[i + core.latency] - x[i]) < 1e-6)
})

test('loud signals never go over the ceiling, including sudden peaks', () => {
  const core = new LimiterCore(SR)
  // A bass note at 2x full scale, then a single-sample spike at 4x.
  const x = sine(0.3, 55, (t) => (t < 0.15 ? 0.3 : 2))
  x[Math.round(0.25 * SR)] = 4
  const { l, r, most } = run(core, x, x)
  assert.ok(peak(l) <= LIMITER_CEILING + 1e-6 && peak(r) <= LIMITER_CEILING + 1e-6, `peak ${peak(l)}`)
  assert.ok(most >= 4 / LIMITER_CEILING - 1e-3, `reported turn-down ${most}`)
  // It turns down rather than squaring off: the loud part keeps most of its shape.
  const loud = l.subarray(Math.round(0.2 * SR), Math.round(0.24 * SR))
  assert.ok(peak(loud) > 0.9, 'uses the room up to the ceiling')
})

test('after a peak it recovers smoothly, without clicks', () => {
  const core = new LimiterCore(SR)
  // A smooth burst up to 3x (the input itself has no jumps), then back to 0.5.
  const x = sine(0.5, 440, (t) => (t > 0.1 && t < 0.12 ? 0.5 + 2.5 * Math.sin((Math.PI * (t - 0.1)) / 0.02) ** 2 : 0.5))
  const { l } = run(core, x)
  // Late on, back to the original level.
  const late = l.subarray(Math.round(0.4 * SR))
  assert.ok(Math.abs(peak(late) - 0.5) < 0.01, `recovered to ${peak(late)}`)
  // No jumps much bigger than the sine's own steps (a click would be one).
  const maxStep = ((2 * Math.PI * 440) / SR) * 3
  for (let i = 1; i < l.length; i++) assert.ok(Math.abs(l[i] - l[i - 1]) < maxStep, `jump at ${i}`)
})

test('switched off, it only delays (and lets the signal clip)', () => {
  const core = new LimiterCore(SR)
  core.enabled = false
  const x = sine(0.1, 220, () => 1.5)
  const { l, most } = run(core, x)
  assert.equal(most, 1)
  assert.ok(peak(l) > 1.4)
})

test('a mono input feeds both outputs', () => {
  const core = new LimiterCore(SR)
  const x = sine(0.05, 220, () => 0.5)
  const l = new Float32Array(x.length)
  const r = new Float32Array(x.length)
  core.process([x], [l, r], x.length)
  assert.deepEqual(l, r)
  assert.ok(peak(l) > 0.49)
})
