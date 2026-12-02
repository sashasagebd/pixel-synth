import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEmptyProject, createTrack } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { clampParam, FX_PARAMS, fromKnob, PRESETS, sanitizeSynth, SYNTH_PARAMS, toKnob, WAVES } from '../src/state/sound.ts'

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`)

test('knob position and value convert both ways for every parameter', () => {
  for (const spec of [...Object.values(SYNTH_PARAMS), ...Object.values(FX_PARAMS)]) {
    assert.equal(fromKnob(spec, 0), spec.min)
    assert.equal(fromKnob(spec, 1), spec.max)
    for (const k of [0.1, 0.37, 0.5, 0.9]) {
      const v = fromKnob(spec, k)
      if (!spec.step) close(toKnob(spec, v), k)
    }
  }
})

test('log parameters put a musically useful value in the middle of the knob', () => {
  // Cutoff 40 Hz..18 kHz: the middle of a log knob is ~850 Hz, not ~9 kHz.
  const mid = fromKnob(SYNTH_PARAMS.cutoff, 0.5)
  assert.ok(mid > 700 && mid < 1000, `mid cutoff ${mid}`)
})

test('stepped parameters snap', () => {
  assert.equal(clampParam(SYNTH_PARAMS.octave, 1.4), 1)
  assert.equal(fromKnob(FX_PARAMS.delaySteps, 0.5), 9) // 1 + 0.5 * 15 = 8.5 -> rounds to 9
})

test('every preset is valid as-is', () => {
  for (const p of PRESETS) assert.deepEqual(sanitizeSynth(p.params), p.params, p.name)
  assert.equal(new Set(PRESETS.map((p) => p.name)).size, PRESETS.length)
})

test('bad synth settings are fixed on load', () => {
  const s = sanitizeSynth({ wave: 'noise', cutoff: 999999, resonance: 'loud', octave: -9 })
  assert.equal(s.wave, WAVES[0])
  assert.equal(s.cutoff, SYNTH_PARAMS.cutoff.max)
  assert.equal(s.resonance, SYNTH_PARAMS.resonance.default)
  assert.equal(s.octave, -2)
})

test('sound settings, sends and effects round-trip; old projects get defaults', () => {
  const p = createEmptyProject()
  const custom = {
    ...p,
    fx: { ...p.fx, delaySteps: 6, reverbDecay: 4 },
    tracks: [
      { ...p.tracks[0], synth: PRESETS[2].params, sends: { delay: 0.3, reverb: 0.5 } },
      createTrack('drum', 'Drums 1', 2, 'd'),
    ],
  }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(custom))), custom)

  // A project saved before Milestone 4.5 has no synth, sends or fx.
  const old = JSON.parse(JSON.stringify(p))
  delete old.fx
  delete old.tracks[0].synth
  delete old.tracks[0].sends
  assert.deepEqual(parseProject(old), p)
})
