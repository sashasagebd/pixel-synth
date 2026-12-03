import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loopTicks, renderSeconds } from '../src/audio/renderPlan.ts'
import { encodeWav, toInt16 } from '../src/io/wav.ts'
import { BAR_TICKS, createEmptyProject, createTrack } from '../src/state/project.ts'

test('WAV header and samples', () => {
  const left = new Float32Array([0, 1, -1, 0.5])
  const right = new Float32Array([0, -1, 1, 2]) // 2 clips to 1
  const wav = encodeWav([left, right], 44100)
  const v = new DataView(wav.buffer)
  const str = (at: number, n: number) => String.fromCharCode(...wav.subarray(at, at + n))
  assert.deepEqual([str(0, 4), str(8, 4), str(12, 4), str(36, 4)], ['RIFF', 'WAVE', 'fmt ', 'data'])
  assert.equal(v.getUint16(22, true), 2) // channels
  assert.equal(v.getUint32(24, true), 44100)
  assert.equal(v.getUint16(34, true), 16) // bits
  assert.equal(v.getUint32(40, true), 4 * 2 * 2) // frames x channels x bytes
  assert.equal(wav.length, 44 + 16)
  // Interleaved L R L R ...
  const s = (i: number) => v.getInt16(44 + i * 2, true)
  assert.deepEqual([s(0), s(1), s(2), s(3), s(4), s(5), s(7)], [0, 0, 32767, -32768, -32768, 32767, 32767])
})

test('float to 16-bit conversion is symmetric and clamps', () => {
  assert.equal(toInt16(0), 0)
  assert.equal(toInt16(1), 32767)
  assert.equal(toInt16(-1), -32768)
  assert.equal(toInt16(5), 32767)
  assert.equal(toInt16(Number.NaN), 0)
})

test('render length: the longest track loop, repeated, plus a tail', () => {
  const p = createEmptyProject() // one 1-bar synth track at 120 BPM: 2 s per bar
  assert.equal(loopTicks(p), BAR_TICKS)
  assert.deepEqual(renderSeconds(p, 4, 2), { music: 8, total: 10 })
  const longer = { ...p, tracks: [...p.tracks, { ...createTrack('drum', 'D', 1), lengthBars: 3 }] }
  assert.equal(loopTicks(longer), 3 * BAR_TICKS)
  // Input tracks don't set the length.
  const withInput = { ...p, tracks: [...p.tracks, { ...createTrack('input', 'In', 2), lengthBars: 4 }] }
  assert.equal(loopTicks(withInput), BAR_TICKS)
  // Capped at 10 minutes.
  assert.equal(renderSeconds({ ...p, bpm: 40 }, 1000, 5).total, 600)
})
