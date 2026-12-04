import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notesInRange } from '../src/audio/scheduler.ts'
import { addNote, duplicatePattern, nextEmptyPattern, patternAt, patternHasNotes, selectPattern, setLengthBars, trackHasNotes } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, createTrack, MAX_PATTERNS, patternLetter, type Track } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { removeRow } from '../src/state/tracks.ts'

const S = BAR_TICKS / 16
const synth = (): Track => createEmptyProject().tracks[0]
const pitches = (t: Track) => t.notes.map((n) => n.pitch).sort()

test('letters A..P', () => {
  assert.equal(patternLetter(0), 'A')
  assert.equal(patternLetter(MAX_PATTERNS - 1), 'P')
})

test('switching patterns keeps each one, notes and length', () => {
  let t = addNote(synth(), 60, 0, S) // A: one note, 1 bar
  t = selectPattern(t, 1) // B starts empty, as long as A
  assert.equal(t.pattern, 1)
  assert.deepEqual(t.notes, [])
  t = setLengthBars(addNote(addNote(t, 64, 0, S), 67, 4 * S, S), 2) // B: two notes, 2 bars
  t = selectPattern(t, 0)
  assert.deepEqual(pitches(t), [60])
  assert.equal(t.lengthBars, 1)
  t = selectPattern(t, 1)
  assert.deepEqual(pitches(t), [64, 67])
  assert.equal(t.lengthBars, 2)
  assert.equal(patternAt(t, 0).notes[0].pitch, 60, 'other patterns are readable without switching')
})

test('a letter never used starts empty, as long as the pattern you came from', () => {
  const t = selectPattern(setLengthBars(synth(), 3), 5)
  assert.equal(t.lengthBars, 3)
  assert.deepEqual(t.notes, [])
})

test('DUPLICATE copies into the next empty letter and switches to it, with new note ids', () => {
  let t = addNote(addNote(synth(), 60, 0, S), 62, S, S)
  t = setLengthBars(t, 2)
  t = selectPattern(addNote(selectPattern(t, 1), 70, 0, S), 0) // B is taken
  const d = duplicatePattern(t)
  assert.equal(d.pattern, 2, 'C: the next empty letter after A (B has notes)')
  assert.deepEqual(pitches(d), [60, 62])
  assert.equal(d.lengthBars, 2)
  assert.ok(d.notes.every((n) => !t.notes.some((o) => o.id === n.id)), 'copies get their own ids')
  assert.deepEqual(patternAt(d, 0).notes.map((n) => n.pitch).sort(), [60, 62], 'A is unchanged')
})

test('the next empty letter wraps around, and DUPLICATE does nothing when all 16 are used', () => {
  let t = synth()
  for (let i = 0; i < MAX_PATTERNS; i++) t = addNote(selectPattern(t, i), 60, 0, S)
  t = selectPattern(t, 14)
  assert.equal(nextEmptyPattern(t), -1)
  assert.equal(duplicatePattern(t), t)
  const gap = selectPattern(selectPattern(t, 2), 14) // still full
  assert.equal(nextEmptyPattern({ ...gap, patterns: gap.patterns.map((p, i) => (i === 1 ? null : p)) }), 1, 'wraps past P to B')
})

test('LOOP plays the current pattern only', () => {
  let t = addNote(synth(), 60, 0, S)
  t = addNote(selectPattern(t, 1), 72, 0, S)
  const due = notesInRange({ ...createEmptyProject(), tracks: [t] }, 0, BAR_TICKS)
  assert.deepEqual(due.map((d) => d.note.pitch), [72])
})

test('patterns survive save and load; the current slot is never stored twice', () => {
  let t = addNote(synth(), 60, 0, S)
  t = setLengthBars(addNote(selectPattern(t, 3), 64, 0, S), 4)
  const p = { ...createEmptyProject(), tracks: [t] }
  const back = parseProject(JSON.parse(JSON.stringify(p)))
  assert.deepEqual(back, p)
  assert.equal(back.tracks[0].patterns[3] ?? null, null)
  // A file with junk in the current slot and bad values gets cleaned up.
  const bad = { ...p, tracks: [{ ...t, pattern: 99, patterns: [{ notes: 'x', lengthBars: 1200 }, 'junk'] }] }
  const fixed = parseProject(JSON.parse(JSON.stringify(bad))).tracks[0]
  assert.equal(fixed.pattern, MAX_PATTERNS - 1)
  assert.deepEqual(fixed.patterns, [{ notes: [], lengthBars: 999 }])
})

test('projects from before patterns load as pattern A with nothing else', () => {
  const p = createEmptyProject()
  const old = { ...p, tracks: p.tracks.map(({ pattern: _a, patterns: _b, ...t }) => ({ ...t, notes: addNote(t as Track, 60, 0, S).notes })) }
  const t = parseProject(JSON.parse(JSON.stringify(old))).tracks[0]
  assert.equal(t.pattern, 0)
  assert.deepEqual(t.patterns, [])
  assert.equal(t.notes.length, 1)
})

test('has-notes checks cover every pattern', () => {
  const t = selectPattern(addNote(synth(), 60, 0, S), 2)
  assert.equal(t.notes.length, 0)
  assert.equal(trackHasNotes(t), true)
  assert.equal(patternHasNotes(t, 0), true)
  assert.equal(patternHasNotes(t, 2), false)
  assert.equal(trackHasNotes(synth()), false)
})

test('removing a kit row removes its notes from every pattern', () => {
  let kit = createTrack('drum', 'Kit', 0)
  if (kit.kind !== 'drum') return
  const [kick, snare] = kit.rows
  kit = addNote(addNote(kit, kick.note, 0, S), snare.note, 4 * S, S) as typeof kit
  kit = addNote(selectPattern(kit, 1), kick.note, 8 * S, S) as typeof kit
  const p = removeRow({ ...createEmptyProject(), tracks: [kit] }, kit.id, kick.id)
  const after = p.tracks[0]
  assert.ok([0, 1].every((i) => patternAt(after, i).notes.every((n) => n.pitch !== kick.note)))
  assert.equal(patternAt(after, 0).notes.length, 1, 'the snare stays')
})
