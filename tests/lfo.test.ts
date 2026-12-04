import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CYCLE, lfoCycle, lfoHz, lfoPhase, lfoSetup, waveAt } from '../src/audio/lfo.ts'
import { createEmptyProject } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { describeChange } from '../src/state/history.ts'
import { defaultSynth, LFO_DIVS, lfoAmount, lfoDepthSpec, matchesPreset, PRESETS, sanitizeSynth, switchEngine, SYNTH_PARAMS, WAVES } from '../src/state/sound.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`)

test('the LFO is off by default, so existing sounds are unchanged', () => {
  const s = defaultSynth()
  assert.equal(s.lfoDepth, 0)
  assert.equal(lfoSetup(s), null)
  for (const p of PRESETS) assert.equal(lfoSetup(p.params), null, p.name)
  // A sound saved before Milestone 19 loads with the LFO off, synced, free-running.
  const { lfoWave, lfoTarget, lfoSync, lfoTrig, lfoDepth, lfoRate, lfoDiv, ...old } = s
  void [lfoWave, lfoTarget, lfoSync, lfoTrig, lfoDepth, lfoRate, lfoDiv]
  assert.deepEqual(sanitizeSynth(old), s)
})

test('synced rates follow the tempo; free rates are in Hz', () => {
  const at = (label: string) => LFO_DIVS.findIndex((d) => d.label === label)
  const p = { ...defaultSynth(), lfoSync: true }
  close(lfoHz({ ...p, lfoDiv: at('1/4') }, 120), 2) // a beat at 120 BPM is 0.5 s
  close(lfoHz({ ...p, lfoDiv: at('1BAR') }, 120), 0.5)
  close(lfoHz({ ...p, lfoDiv: at('4BAR') }, 120), 0.125)
  close(lfoHz({ ...p, lfoDiv: at('1/8T') }, 120), 6)
  close(lfoHz({ ...p, lfoDiv: at('1/16') }, 90), 6)
  close(lfoHz({ ...p, lfoSync: false, lfoRate: 7.5 }, 120), 7.5)
  // Slowest first, so turning the knob up goes faster.
  for (let i = 1; i < LFO_DIVS.length; i++) assert.ok(LFO_DIVS[i].beats < LFO_DIVS[i - 1].beats)
  assert.equal(SYNTH_PARAMS.lfoDiv.max, LFO_DIVS.length - 1)
  assert.equal(SYNTH_PARAMS.lfoDiv.format(SYNTH_PARAMS.lfoDiv.default), '1/8')
})

test('a free-running LFO lines up with the bars', () => {
  // 1 bar at 120 BPM = 2 s, starting at tick 0's time.
  close(lfoPhase(5, 1, 0.5), 0) // two bars after the grid start
  close(lfoPhase(6, 1, 0.5), 0.5)
  close(lfoPhase(0.5, 1, 0.5), 0.75) // before the grid start (count-in) still has a phase
})

test('waves start where expected and stay within -1..1', () => {
  close(waveAt('sine', 0), 0)
  close(waveAt('sine', 0.25), 1)
  close(waveAt('triangle', 0), 0)
  close(waveAt('triangle', 0.25), 1)
  close(waveAt('triangle', 0.75), -1)
  assert.equal(waveAt('square', 0.1), 1)
  assert.equal(waveAt('square', 0.6), -1)
  assert.equal(waveAt('sawtooth', 0), 1)
  for (const w of WAVES) {
    const c = lfoCycle(w, 'pitch')
    assert.equal(c.length, CYCLE)
    for (const v of c) assert.ok(v >= -1 && v <= 1, `${w} ${v}`)
    // Volume dips from full (0) down to -1 times the depth, never above.
    for (const v of lfoCycle(w, 'volume')) assert.ok(v >= -1 && v <= 0, `${w} volume ${v}`)
  }
})

test('DEPTH means something fitting for each target', () => {
  assert.equal(lfoAmount('pitch', 1), 1200) // an octave
  close(lfoAmount('pitch', 0.5), 300) // squared: small vibratos get most of the knob
  assert.equal(lfoAmount('cutoff', 0.5), 2400) // 2 octaves, in cents
  assert.equal(lfoAmount('volume', 0.5), 0.5)
  assert.equal(lfoAmount('fm', 1), 5)
  assert.equal(lfoDepthSpec('pitch').format(0.5), '300c')
  assert.equal(lfoDepthSpec('cutoff').format(0.5), '2.0oct')
  assert.equal(lfoDepthSpec('pan').format(0.5), '50%')
})

test('FM as a target only on the FM engine', () => {
  const fm = { ...defaultSynth(), engine: 'fm' as const, lfoTarget: 'fm' as const, lfoDepth: 0.5 }
  assert.equal(lfoSetup(fm)?.target, 'fm')
  assert.equal(lfoSetup({ ...fm, engine: 'sub' }), null)
  assert.equal(sanitizeSynth({ ...fm, engine: 'sub' }).lfoTarget, 'pitch')
  assert.equal(sanitizeSynth(fm).lfoTarget, 'fm')
})

test('LFO settings round-trip, are fixed on load, and are kept per engine', () => {
  const p = createEmptyProject()
  const lfo = { lfoWave: 'square' as const, lfoTarget: 'pan' as const, lfoSync: false, lfoTrig: true, lfoDepth: 0.4, lfoRate: 0.3, lfoDiv: 2 }
  const t = { ...p.tracks[0], synth: { ...defaultSynth(), ...lfo } }
  const custom = { ...p, tracks: [t] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(custom))), custom)

  const bad = sanitizeSynth({ lfoWave: 'noise', lfoTarget: 'everything', lfoSync: 'yes', lfoTrig: 1, lfoDepth: 9, lfoRate: -1, lfoDiv: 4.6 })
  assert.equal(bad.lfoWave, 'sine')
  assert.equal(bad.lfoTarget, 'pitch')
  assert.equal(bad.lfoSync, true)
  assert.equal(bad.lfoTrig, false)
  assert.equal(bad.lfoDepth, 1)
  assert.equal(bad.lfoRate, SYNTH_PARAMS.lfoRate.min)
  assert.equal(bad.lfoDiv, 5)

  // Switching to FM and back brings the subtractive sound's LFO back with it.
  const toFm = switchEngine(t.synth, undefined, 'fm')!
  assert.equal(toFm.synth.lfoDepth, 0)
  const back = switchEngine(toFm.synth, toFm.otherSounds, 'sub')!
  assert.deepEqual(back.synth, t.synth)

  // Turning up the LFO means the sound no longer matches its preset.
  assert.ok(matchesPreset(defaultSynth(), PRESETS[0]))
  assert.ok(!matchesPreset({ ...defaultSynth(), lfoDepth: 0.2 }, PRESETS[0]))
})

test('LFO edits are named for undo', () => {
  const a = createEmptyProject()
  const b = { ...a, tracks: [{ ...a.tracks[0], synth: { ...defaultSynth(), lfoDepth: 0.3 } }] }
  assert.match(describeChange(a, b)?.label ?? '', /LFO DEPTH/)
})
