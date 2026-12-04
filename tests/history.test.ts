import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeChange, History, HISTORY_LIMIT, MERGE_MS } from '../src/state/history.ts'
import { addNote, duplicatePattern, selectPattern, setLengthBars } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, type Project, type SynthTrack, type Track } from '../src/state/project.ts'
import { addClip, moveClip, removeClip, resizeClip, setSongMode, setSongStart } from '../src/state/song.ts'
import { applyPreset, PRESETS, switchEngine } from '../src/state/sound.ts'
import { addTrack, moveTrack, removeRow, removeTrack, setKeysTrack, setRowSampleOptions } from '../src/state/tracks.ts'

const S = BAR_TICKS / 16
const mapTrack = (p: Project, i: number, f: (t: Track) => Track): Project => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? f(t) : t)) })
const synthOf = (p: Project) => p.tracks[0] as SynthTrack
const setCutoff = (p: Project, v: number) => mapTrack(p, 0, (t) => ({ ...(t as SynthTrack), synth: { ...(t as SynthTrack).synth, cutoff: v } }))
const label = (a: Project, b: Project) => describeChange(a, b)?.label ?? null

test('changes are named after what changed, with the track', () => {
  const p = createEmptyProject()
  assert.equal(label(p, setCutoff(p, 500)), 'CUTOFF (SYNTH 1)')
  assert.equal(label(p, mapTrack(p, 0, (t) => addNote(t, 60, 0, S))), 'NOTES A (SYNTH 1)')
  assert.equal(label(p, mapTrack(p, 0, (t) => ({ ...t, volume: 0.3 }))), 'VOLUME (SYNTH 1)')
  assert.equal(label(p, mapTrack(p, 0, (t) => ({ ...t, sends: { ...t.sends, reverb: 0.5 } }))), 'REVERB SEND (SYNTH 1)')
  assert.equal(label(p, mapTrack(p, 0, (t) => setLengthBars(t, 2))), 'LENGTH A (SYNTH 1)')
  assert.equal(label(p, { ...p, bpm: 90 }), 'TEMPO')
  assert.equal(label(p, { ...p, fx: { ...p.fx, reverbDecay: 4 } }), 'REVERB SIZE')
  assert.equal(label(p, { ...p, name: 'Song' }), 'RENAME PROJECT')
})

test('presets and engine switches are one named change', () => {
  const p = createEmptyProject()
  const t = synthOf(p)
  const preset = PRESETS.find((x) => x.params.engine === 'sub' && x.params.cutoff !== t.synth.cutoff)!
  assert.equal(label(p, mapTrack(p, 0, () => ({ ...t, synth: applyPreset(t.synth, preset) }))), 'PRESET (SYNTH 1)')
  const sw = switchEngine(t.synth, t.otherSounds, 'fm')!
  assert.equal(label(p, mapTrack(p, 0, () => ({ ...t, ...sw }))), 'ENGINE (SYNTH 1)')
})

test('tracks, kit rows and clips', () => {
  const p0 = createEmptyProject()
  const { project: p, id } = addTrack(p0, 'drum')
  assert.equal(label(p0, p), 'ADD TRACK')
  assert.equal(label(p, removeTrack(p, id!)), 'DELETE TRACK')
  assert.equal(label(p, moveTrack(p, id!, 0)), 'MOVE TRACK')
  const kit = p.tracks[1]
  if (kit.kind !== 'drum') throw new Error('expected a kit')
  assert.equal(label(p, removeRow(p, kit.id, kit.rows[0].id)), `REMOVE ROW (${kit.name.toUpperCase()})`)
  assert.equal(label(p, setRowSampleOptions(p, kit.id, kit.rows[0].id, { tune: 3 })), `TUNE (${kit.name.toUpperCase()})`)

  const { project: c, id: clip } = addClip(p, p.tracks[0].id, 0)
  assert.equal(label(p, c), 'ADD CLIP')
  assert.equal(label(c, moveClip(c, clip!, 3)), 'MOVE CLIP')
  assert.equal(label(c, resizeClip(c, clip!, 3)), 'RESIZE CLIP')
  assert.equal(label(c, removeClip(c, clip!)), 'DELETE CLIP')
  // A new object with nothing changed in it isn't a step.
  assert.equal(label(c, removeClip(c, 'no-such-clip')), null)
})

test('navigation alone is not a change', () => {
  const p0 = createEmptyProject()
  const p = mapTrack(p0, 0, (t) => setLengthBars(addNote(t, 60, 0, S), 2))
  assert.equal(label(p, mapTrack(p, 0, (t) => selectPattern(t, 1))), null, 'switching to a letter never used')
  const withB = mapTrack(p, 0, (t) => selectPattern(addNote(selectPattern(t, 1), 72, 0, S), 0))
  assert.equal(label(withB, mapTrack(withB, 0, (t) => selectPattern(t, 1))), null, 'switching to a used letter')
  assert.equal(label(p, setSongMode(p, 'song')), null)
  assert.equal(label(p, setSongStart(p, 4)), null)
  const two = addTrack(p, 'synth')
  assert.equal(label(two.project, setKeysTrack(two.project, two.id!)), null)
  // ...but DUPLICATE (which also switches) is.
  assert.equal(label(p, mapTrack(p, 0, duplicatePattern)), 'DUPLICATE (SYNTH 1)')
})

test('one drag is one step; separate presses are separate steps', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const p1 = setCutoff(p0, 1000)
  const p2 = setCutoff(p1, 800)
  const p3 = setCutoff(p2, 600)
  h.record(p0, p1, 1, true, 0)
  h.record(p1, p2, 1, true, 5000) // still held: merges however long the drag takes
  h.record(p2, p3, 1, true, 6000)
  assert.equal(h.undoLabel, 'CUTOFF (SYNTH 1)')
  assert.equal(h.undo()!.before, p0)
  assert.equal(h.undoLabel, null)
  assert.equal(h.redo()!.after, p3)

  const h2 = new History()
  h2.record(p0, p1, 1, false, 0)
  h2.record(p1, p2, 2, false, 10) // a new press
  assert.equal(h2.undo()!.before, p1)
  assert.equal(h2.undo()!.before, p0)
})

test('arrow keys merge while quick, then start a new step', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const p1 = setCutoff(p0, 1000)
  const p2 = setCutoff(p1, 900)
  const p3 = setCutoff(p2, 800)
  h.record(p0, p1, 1, false, 0)
  h.record(p1, p2, 1, false, MERGE_MS - 1)
  h.record(p2, p3, 1, false, MERGE_MS * 3)
  assert.equal(h.undo()!.before, p2)
  assert.equal(h.undo()!.before, p0)
  assert.equal(h.undo(), undefined)
})

test('different things in one press, or turning a knob back, are handled', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const p1 = setCutoff(p0, 1000)
  const p2 = { ...p1, bpm: 100 }
  h.record(p0, p1, 1, true, 0)
  h.record(p1, p2, 1, true, 1) // something else: its own step
  assert.equal(h.undo()!.label, 'TEMPO')
  assert.equal(h.undo()!.label, 'CUTOFF (SYNTH 1)')

  const back = new History()
  back.record(p0, p1, 1, true, 0)
  back.record(p1, setCutoff(p1, synthOf(p0).synth.cutoff), 1, true, 10)
  assert.equal(back.undoLabel, null, 'turned back to where it started: no step')
})

test('navigation is not recorded, but undo brings it back with the edit', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const edited = mapTrack(p0, 0, (t) => addNote(t, 60, 0, S))
  h.record(p0, edited, 1, false, 0)
  const browsed = mapTrack(edited, 0, (t) => selectPattern(t, 1))
  h.record(edited, browsed, 2, false, 10)
  assert.equal(h.undoLabel, 'NOTES A (SYNTH 1)')
  const restored = h.undo()!.before
  assert.equal(restored.tracks[0].pattern, 0)
})

test('a new change clears redo; after undo the next change is a new step', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const p1 = setCutoff(p0, 1000)
  const p2 = setCutoff(p1, 900)
  h.record(p0, p1, 1, false, 0)
  h.record(p1, p2, 2, false, 10)
  h.undo() // back to p1
  const p3 = setCutoff(p1, 700)
  h.record(p1, p3, 2, false, 20) // same gesture and thing as the first step, but after an undo
  assert.equal(h.redoLabel, null)
  assert.equal(h.undo()!.before, p1)
  assert.equal(h.undo()!.before, p0)
})

test('NEW and IMPORT are named steps; history keeps the last 100 steps', () => {
  const h = new History()
  const p0 = createEmptyProject()
  const fresh = createEmptyProject()
  h.record(p0, fresh, 1, false, 0, 'NEW PROJECT')
  assert.equal(h.undoLabel, 'NEW PROJECT')
  assert.equal(h.undo()!.before, p0)

  const long = new History()
  let p = p0
  for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
    const next = { ...p, bpm: 60 + i }
    long.record(p, next, i, false, i * 10_000)
    p = next
  }
  let n = 0
  while (long.undo()) n++
  assert.equal(n, HISTORY_LIMIT)
})

test('changes say where they happened, so undo can show it', () => {
  const p0 = createEmptyProject()
  const id = p0.tracks[0].id
  const p1 = mapTrack(p0, 0, (t) => setLengthBars(t, 4))
  const p2 = mapTrack(p1, 0, (t) => addNote(t, 75, BAR_TICKS * 2 + S, S))
  assert.deepEqual(describeChange(p1, p2)!.reveal, { trackId: id, window: 'sequencer', bar: 2, pitch: 75 })
  assert.deepEqual(describeChange(p2, p1)!.reveal, { trackId: id, window: 'sequencer', bar: 2, pitch: 75 }, 'removing a note too')
  assert.deepEqual(describeChange(p0, setCutoff(p0, 300))!.reveal, { trackId: id, window: 'sound', bar: undefined, pitch: undefined })
  assert.equal(describeChange(p0, mapTrack(p0, 0, (t) => ({ ...t, volume: 0.2 })))!.reveal, undefined, 'mixer and tracks list show every track')
  const h = new History()
  h.record(p1, p2, 1, false, 0)
  assert.equal(h.undo()!.reveal?.bar, 2)
})

test('EQ and limiter changes are named', () => {
  const p = createEmptyProject()
  const eq = mapTrack(p, 0, (t) => ({ ...t, eq: { ...t.eq, midFreq: 2500 } }))
  assert.equal(label(p, eq), 'MID FREQ (SYNTH 1)')
  assert.equal(describeChange(p, eq)!.reveal?.window, 'sound')
  assert.equal(label(p, { ...p, limiter: false }), 'LIMIT')
})
