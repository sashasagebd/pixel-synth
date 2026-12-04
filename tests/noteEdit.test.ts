import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyMoved, deleteNotes, drawNote, moveNotes, notesInBox, resizeNotes, setVelocities, snapFloor, snapTicks } from '../src/state/noteEdit.ts'
import { recordNote } from '../src/state/noteRecording.ts'
import { addNote, setLengthBars } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, type NoteEvent, type SynthTrack, type Track } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'

const S = BAR_TICKS / 16
const synth = (bars = 1): Track => setLengthBars(createEmptyProject().tracks[0], bars)
const shape = (t: Track) => t.notes.map((n) => [n.pitch, n.startTick, n.durationTicks]).sort((a, b) => a[1] - b[1] || a[0] - b[0])

test('snap grids and drawing', () => {
  const t = synth()
  assert.equal(snapTicks(t, 'step'), S)
  assert.equal(snapTicks(t, 'beat'), 96)
  assert.equal(snapTicks(t, 'off'), 1)
  assert.equal(snapFloor(S * 2 + 17, S), S * 2)
  const { track, id } = drawNote(t, 60, S * 15, S * 4)
  assert.deepEqual(shape(track), [[60, S * 15, S * 4]], 'runs past the end')
  assert.equal(track.lengthBars, 2, 'the pattern grows to the bar the note ends in')
  assert.equal(track.notes[0].id, id)
  assert.equal(drawNote(t, 60, BAR_TICKS * 6 + S, S).track.lengthBars, 7)
})

test('moving keeps ids and the group inside the pattern and pitch range', () => {
  let t = addNote(addNote(synth(), 60, 0, S), 64, S * 4, S)
  const ids = new Set(t.notes.map((n) => n.id))
  const original = t.notes
  t = moveNotes(t, original, ids, S * 2, 3)
  assert.deepEqual(shape(t), [
    [63, S * 2, S],
    [67, S * 6, S],
  ])
  assert.deepEqual(new Set(t.notes.map((n) => n.id)), ids)
  const clamped = moveNotes(t, original, ids, -S * 10, 200)
  assert.deepEqual(shape(clamped), [
    [123, 0, S],
    [127, S * 4, S],
  ])
  const late = moveNotes(t, original, ids, BAR_TICKS * 3, 0)
  assert.deepEqual(shape(late).map((n) => n[1]), [BAR_TICKS * 3, BAR_TICKS * 3 + S * 4], 'moved past the end')
  assert.equal(late.lengthBars, 4, 'grows to fit')
  assert.equal(moveNotes(t, original, ids, -S, 0).lengthBars, 1, 'never shrinks')
})

test('a moved note trims notes it lands on, but only where it ends up', () => {
  const t = addNote(addNote(synth(), 60, 0, S * 4), 62, S * 8, S)
  const mover = t.notes.find((n) => n.pitch === 62)!
  const ids = new Set([mover.id])
  // Passing over the long note and coming back leaves it whole (computed from the originals).
  const over = moveNotes(t, t.notes, ids, -S * 6, -2) // onto 60 at step 3: trims the long note to 2 steps
  assert.deepEqual(shape(over), [
    [60, 0, S * 2],
    [60, S * 2, S],
  ])
  const back = moveNotes(t, t.notes, ids, 0, 0)
  assert.deepEqual(shape(back), shape(t))
  // Landing exactly on a note's start removes it.
  assert.deepEqual(shape({ ...t, notes: applyMoved(t.notes, [{ ...mover, pitch: 60, startTick: 0 }]) }), [[60, 0, S]])
})

test('resizing snaps the end; never shorter than a step; past the end the pattern grows', () => {
  const t = addNote(synth(), 60, S * 2, S)
  const ids = new Set(t.notes.map((n) => n.id))
  assert.deepEqual(shape(resizeNotes(t, t.notes, ids, S * 2 + 5, S)), [[60, S * 2, S * 3]])
  assert.deepEqual(shape(resizeNotes(t, t.notes, ids, -S * 5, S)), [[60, S * 2, S]])
  const long = resizeNotes(t, t.notes, ids, BAR_TICKS, S)
  assert.deepEqual(shape(long), [[60, S * 2, S * 17]])
  assert.equal(long.lengthBars, 2)
  assert.deepEqual(shape(resizeNotes(t, t.notes, ids, 7, 1)), [[60, S * 2, S + 7]], 'free')
})

test('delete, velocity and box select', () => {
  let t = addNote(addNote(addNote(synth(), 60, 0, S), 64, S * 4, S), 72, S * 8, S)
  const box = notesInBox(t, S * 3, S * 9, 63, 80)
  assert.deepEqual(new Set(t.notes.filter((n) => n.pitch !== 60).map((n) => n.id)), box)
  t = setVelocities(t, box, 0.3)
  assert.deepEqual(t.notes.map((n) => n.velocity).sort(), [0.3, 0.3, 0.75])
  assert.deepEqual(shape(deleteNotes(t, box)), [[60, 0, S]])
})

test('REC FREE keeps the timing as played (synth tracks); SNAP snaps', () => {
  const p0 = createEmptyProject()
  const free: SynthTrack = { ...(p0.tracks[0] as SynthTrack), recFree: true }
  const p = { ...p0, tracks: [free] }
  const q = recordNote(p, free.id, 60, S * 2 + 7, S * 3 + 2, 1)
  assert.deepEqual(shape(q.tracks[0]), [[60, S * 2 + 7, S - 5]])
  assert.deepEqual(shape(recordNote(p, free.id, 62, -3, 20, 1).tracks[0]), [[62, 0, 20]], 'a hair early for bar 1 lands on it')
  assert.deepEqual(shape(recordNote(p, free.id, 62, 100, 101, 1).tracks[0]), [[62, 100, 6]], 'at least a 64th')
  const snapped = recordNote(p0, p0.tracks[0].id, 60, S * 2 + 7, S * 3 + 2, 1)
  assert.deepEqual(shape(snapped.tracks[0]), [[60, S * 2, S]])
})

test('recFree: default off, kept through save and load', () => {
  const p = createEmptyProject()
  assert.equal((p.tracks[0] as SynthTrack).recFree, false)
  const on = { ...p, tracks: [{ ...(p.tracks[0] as SynthTrack), recFree: true }] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(on))), on)
  const old = JSON.parse(JSON.stringify(p))
  delete old.tracks[0].recFree
  assert.equal((parseProject(old).tracks[0] as SynthTrack).recFree, false)
})

export type { NoteEvent }
