import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envelopeAt } from '../src/audio/hold.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`)

test('an envelope value at any moment, for browsers without cancelAndHoldAtTime (Firefox)', () => {
  const amp = { start: 1, from: 0, attackEnd: 1.2, peak: 0.3, sustain: 0.15, decay: 0.3 }
  assert.deepEqual(envelopeAt(amp, 0.5), { value: 0 })
  const mid = envelopeAt(amp, 1.1)
  close(mid.value, 0.15)
  assert.equal(mid.ramp, 'linear', 'released during the attack: ramp to where it got')
  close(envelopeAt(amp, 1.2).value, 0.3)
  close(envelopeAt(amp, 1.3).value, 0.15 + 0.15 * Math.exp(-1)) // one time constant (decay / 3) later
  assert.equal(envelopeAt(amp, 5).ramp, undefined)
  close(envelopeAt(amp, 50).value, 0.15)
  // The filter's attack is exponential: halfway in time is the geometric middle.
  const filter = { start: 0, from: 100, attackEnd: 1, peak: 1600, sustain: 400, decay: 1, exp: true }
  close(envelopeAt(filter, 0.5).value, 400, 1e-6)
  assert.equal(envelopeAt(filter, 0.5).ramp, 'exp')
})
