import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEmptyProject } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { applyPreset, defaultSynth, ENGINE_ONLY, matchesPreset, PRESETS, presetsFor, sanitizeSynth, switchEngine, SYNTH_PARAMS } from '../src/state/sound.ts'

test('older sounds load as the subtractive engine with FM defaults filled in', () => {
  const old = { wave: 'square', cutoff: 900 } // saved before FM existed
  const s = sanitizeSynth(old)
  assert.equal(s.engine, 'sub')
  assert.equal(s.wave, 'square')
  assert.equal(s.cutoff, 900)
  assert.equal(s.fmWave, 'sine')
  assert.equal(s.ratio, 1)
  assert.equal(s.amount, 2)
  assert.equal(sanitizeSynth({ engine: 'wavetable' }).engine, 'sub', 'unknown engines fall back')
})

test('FM settings are clamped and RATIO snaps to halves', () => {
  const s = sanitizeSynth({ engine: 'fm', ratio: 3.3, fine: 9, amount: -1, fmWave: 'noise' })
  assert.equal(s.engine, 'fm')
  assert.equal(s.ratio, 3.5)
  assert.equal(s.fine, 0.5)
  assert.equal(s.amount, 0)
  assert.equal(s.fmWave, 'sine')
})

test('an FM track survives save and load', () => {
  const p = createEmptyProject()
  const fm = { ...p.tracks[0], synth: { ...presetsFor('fm')[1].params } }
  const project = { ...p, tracks: [fm] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))), project)
})

test('each engine has its own presets, and every preset is valid', () => {
  assert.ok(presetsFor('sub').length >= 6)
  assert.ok(presetsFor('fm').length >= 5)
  assert.equal(presetsFor('smp').length, 1)
  assert.equal(presetsFor('sub').length + presetsFor('fm').length + presetsFor('smp').length, PRESETS.length)
  for (const p of PRESETS) assert.deepEqual(sanitizeSynth(p.params), p.params, `${p.name} is within ranges`)
  assert.equal(new Set(PRESETS.map((p) => p.name)).size, PRESETS.length, 'names are unique')
})

test('loading a preset keeps the other engine own settings, so switching back restores them', () => {
  const mine = { ...defaultSynth(), wave: 'square' as const, detune: 33 } // a custom SUB sound
  const bell = PRESETS.find((p) => p.name === 'Bell')!
  const fm = applyPreset(mine, bell)
  assert.equal(fm.engine, 'fm')
  assert.equal(fm.ratio, 3.5)
  assert.equal(fm.wave, 'square', 'SUB oscillator kept')
  assert.equal(fm.detune, 33)
  assert.ok(matchesPreset(fm, bell), 'still reads as the Bell preset')
  const back = { ...fm, engine: 'sub' as const }
  assert.equal(back.wave, 'square')
  assert.equal(matchesPreset(back, bell), false, 'another engine never matches')
})

test('editing a setting the preset engine uses makes it stop matching; others do not', () => {
  const bell = PRESETS.find((p) => p.name === 'Bell')!
  assert.equal(matchesPreset({ ...bell.params, amount: 5 }, bell), false)
  assert.equal(matchesPreset({ ...bell.params, cutoff: 500 }, bell), false, 'shared settings count')
  assert.equal(matchesPreset({ ...bell.params, detune: 40 }, bell), true, 'SUB-only settings do not')
})

test('every setting belongs to exactly one group: SUB only, FM only or shared', () => {
  const all = [...Object.keys(SYNTH_PARAMS), 'wave', 'fmWave']
  for (const k of ENGINE_ONLY.sub) assert.ok(!ENGINE_ONLY.fm.includes(k))
  for (const k of [...ENGINE_ONLY.sub, ...ENGINE_ONLY.fm]) assert.ok(all.includes(k as string), `${String(k)} exists`)
})

test('switching engines swaps whole sounds, so switching back restores the sound exactly', () => {
  const mySub = { ...defaultSynth(), wave: 'square' as const, cutoff: 700, attack: 0.3 }
  // First switch to FM: starts from FM Init (not the SUB filter), and keeps the SUB sound.
  const toFm = switchEngine(mySub, undefined, 'fm')!
  assert.deepEqual(toFm.synth, presetsFor('fm')[0].params)
  assert.deepEqual(toFm.otherSounds, { sub: mySub })
  // Make an FM sound, go back to SUB, then to FM again.
  const myFm = applyPreset(toFm.synth, PRESETS.find((p) => p.name === 'Bell')!)
  const back = switchEngine(myFm, toFm.otherSounds, 'sub')!
  assert.deepEqual(back.synth, mySub, 'SUB sound fully restored, filter and envelopes included')
  const again = switchEngine(back.synth, back.otherSounds, 'fm')!
  assert.deepEqual(again.synth, myFm, 'and the FM sound too')
  // Three engines (Milestone 23): each keeps its own last sound.
  const toSmp = switchEngine(again.synth, again.otherSounds, 'smp')!
  assert.deepEqual(Object.keys(toSmp.otherSounds).sort(), ['fm', 'sub'])
  const mySmp = { ...toSmp.synth, sampleId: 's1', root: 57 }
  const viaSub = switchEngine(mySmp, toSmp.otherSounds, 'sub')!
  assert.deepEqual(viaSub.synth, mySub)
  assert.deepEqual(switchEngine(viaSub.synth, viaSub.otherSounds, 'smp')!.synth, mySmp)
  assert.equal(switchEngine(mySub, undefined, 'sub'), null, 'same engine: nothing to do')
})

test('the stored other sounds survive save and load; same-engine ones are dropped; old files keep their one other sound', () => {
  const p = createEmptyProject()
  const t = p.tracks[0]
  if (t.kind !== 'synth') return
  const sw = switchEngine(t.synth, undefined, 'fm')!
  const project = { ...p, tracks: [{ ...t, ...sw }] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))), project)
  const odd = { ...p, tracks: [{ ...t, otherSounds: { sub: t.synth } }] }
  assert.equal('otherSounds' in parseProject(JSON.parse(JSON.stringify(odd))).tracks[0], false)
  // A file from before Milestone 23 stored one `otherSound`.
  const fmSound = presetsFor('fm')[0].params
  const old = { ...p, tracks: [{ ...t, otherSound: fmSound }] }
  const loaded = parseProject(JSON.parse(JSON.stringify(old))).tracks[0]
  assert.deepEqual(loaded.kind === 'synth' && loaded.otherSounds, { fm: fmSound })
})
