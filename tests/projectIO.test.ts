import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addNote } from '../src/state/pattern.ts'
import { createEmptyProject } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'

test('a project round-trips through JSON', () => {
  const p = createEmptyProject()
  const withNotes = { ...p, bpm: 97, tracks: [addNote(addNote(p.tracks[0], 60, 0, 24), 64, 48, 96, 1)] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(withNotes))), withNotes)
})

test('garbage falls back to an empty project', () => {
  for (const bad of [null, 'x', 42, {}, { version: 99, tracks: [] }, { version: 1, tracks: [] }]) {
    assert.deepEqual(parseProject(bad), createEmptyProject())
  }
})

test('out-of-range values are clamped and bad notes dropped', () => {
  const p = parseProject({
    version: 1,
    bpm: 9999,
    swing: -3,
    tracks: [
      {
        kind: 'synth', id: 'a', name: 'A', resolution: '7n', lengthBars: 1200, volume: 5,
        notes: [
          { id: 'ok', startTick: 0, durationTicks: 24, pitch: 200, velocity: 3 },
          { id: 'neg', startTick: -5, durationTicks: 24, pitch: 60, velocity: 0.5 },
          { id: 'zero', startTick: 0, durationTicks: 0, pitch: 60, velocity: 0.5 },
          'junk',
        ],
      },
      { kind: 'synth', id: 'a', name: 'duplicate id' },
      { kind: 'mystery', id: 'b' },
    ],
  })
  assert.equal(p.bpm, 240)
  assert.equal(p.swing, 0)
  assert.equal(p.tracks.length, 1)
  const t = p.tracks[0]
  assert.deepEqual([t.resolution, t.lengthBars, t.volume], ['16n', 999, 1])
  assert.deepEqual(t.notes.map((n) => [n.id, n.pitch, n.velocity]), [['ok', 127, 1]])
})

test('EQ and the limiter (Milestone 16): defaults, validation, round trip', async () => {
  const { EQ_PARAMS } = await import('../src/state/sound.ts')
  const p = createEmptyProject()
  assert.equal(p.limiter, true)
  assert.deepEqual(p.tracks[0].eq, { low: 0, mid: 0, midFreq: 1000, high: 0 })
  // Older files have neither: flat EQ, limiter on.
  const old = JSON.parse(JSON.stringify(p))
  delete old.limiter
  delete old.tracks[0].eq
  const loaded = parseProject(old)
  assert.equal(loaded.limiter, true)
  assert.deepEqual(loaded.tracks[0].eq, p.tracks[0].eq)
  // Bad values are fixed; good ones survive a round trip.
  const bad = JSON.parse(JSON.stringify(p))
  bad.limiter = false
  bad.tracks[0].eq = { low: 99, mid: 'x', midFreq: 3000, high: -6 }
  const fixed = parseProject(bad)
  assert.equal(fixed.limiter, false)
  assert.deepEqual(fixed.tracks[0].eq, { low: EQ_PARAMS.low.max, mid: 0, midFreq: 3000, high: -6 })
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(fixed))), fixed)
})
