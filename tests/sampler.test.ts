import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remapSamples, usedSampleIds as zipSampleIds } from '../src/io/projectFile.ts'
import { createEmptyProject, type Project, type SynthTrack } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { applyPreset, defaultSynth, matchesPreset, noteName, presetsFor, sanitizeSynth, switchEngine, SYNTH_PARAMS } from '../src/state/sound.ts'
import { sampleUses, trackSampleIds, usedSampleIds } from '../src/state/tracks.ts'

const smp = (sampleId: string) => ({ ...presetsFor('smp')[0].params, sampleId, root: 57, smpLoop: true, loopStart: 0.2, loopEnd: 0.6 })

function project(): { p: Project; t: SynthTrack } {
  const p = createEmptyProject()
  const t = { ...(p.tracks[0] as SynthTrack), synth: smp('s1'), otherSounds: { sub: defaultSynth() } }
  return { p: { ...p, tracks: [t] }, t }
}

test('the sampler sound round-trips; bad values are fixed', () => {
  const { p } = project()
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(p))), p)
  const bad = sanitizeSynth({ engine: 'smp', sampleId: 42, root: 300, loopEnd: -1, smpLoop: 'yes' })
  assert.equal(bad.sampleId, '')
  assert.equal(bad.root, 127)
  assert.equal(bad.loopEnd, SYNTH_PARAMS.loopEnd.min)
  assert.equal(bad.smpLoop, false)
  assert.equal(noteName(60), 'C4')
  assert.equal(SYNTH_PARAMS.root.format(57), 'A3')
})

test('samplers count as using their sample: zips, the library, loading', () => {
  const { p, t } = project()
  assert.deepEqual(trackSampleIds(t), ['s1'])
  // A sampler sound stored while another engine plays still counts for zips (so switching back works), not for loading.
  const sw = switchEngine(t.synth, t.otherSounds, 'sub')!
  const q = { ...p, tracks: [{ ...t, ...sw }] }
  assert.deepEqual(trackSampleIds(q.tracks[0], false), [])
  assert.deepEqual([...usedSampleIds(q)], ['s1'])
  assert.deepEqual([...zipSampleIds(q)], ['s1'])
  assert.equal(sampleUses(q, 's1'), 1)
  // Importing a zip that stored the sample under a new id points the sampler at it, also in stored sounds.
  const moved = remapSamples(q, new Map([['s1', 'n9']])).tracks[0] as SynthTrack
  assert.equal(moved.otherSounds?.smp?.sampleId, 'n9')
  assert.equal((remapSamples(p, new Map([['s1', 'n9']])).tracks[0] as SynthTrack).synth.sampleId, 'n9')
})

test('loading the SMP preset keeps the sample and its setup; picking a sample keeps the preset matched', () => {
  const mine = { ...smp('s1'), cutoff: 900 }
  const init = presetsFor('smp')[0]
  const back = applyPreset(mine, init)
  assert.equal(back.cutoff, init.params.cutoff)
  assert.deepEqual([back.sampleId, back.root, back.smpLoop, back.loopStart], ['s1', 57, true, 0.2])
  assert.ok(matchesPreset(back, init))
})
