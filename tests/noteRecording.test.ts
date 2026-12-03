import assert from 'node:assert/strict'
import { test } from 'node:test'
import { swingTick } from '../src/audio/scheduler.ts'
import { History } from '../src/state/history.ts'
import { canRecord, loopPass, recordNote, unswingTick } from '../src/state/noteRecording.ts'
import { addNote, setLengthBars } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, type Project, type Track } from '../src/state/project.ts'
import { addTrack } from '../src/state/tracks.ts'

const S = BAR_TICKS / 16 // a 16th, the default step
const project = (bars = 1): { p: Project; id: string } => {
  const p0 = createEmptyProject()
  const p = { ...p0, tracks: [setLengthBars(p0.tracks[0], bars)] }
  return { p, id: p.tracks[0].id }
}
const notes = (p: Project, id: string) =>
  p.tracks.find((t) => t.id === id)!.notes.map((n) => [n.pitch, n.startTick / S, n.durationTicks / S]).sort((a, b) => a[1] - b[1] || a[0] - b[0])

test('starts snap to the nearest step, lengths to whole steps (at least one)', () => {
  const { p, id } = project()
  let q = recordNote(p, id, 60, 2 * S + 5, 4 * S - 3, 0.9) // a bit late, a bit short
  q = recordNote(q, id, 62, 6 * S - 7, 6 * S + 2, 0.5) // early, very short
  assert.deepEqual(notes(q, id), [
    [60, 2, 2],
    [62, 6, 1],
  ])
  assert.equal(q.tracks[0].notes.find((n) => n.pitch === 60)!.velocity, 0.9, 'velocity kept as played')
})

test('loop passes wrap onto the pattern; a note just before the loop restarts lands on step 1', () => {
  const { p, id } = project(1)
  let q = recordNote(p, id, 60, BAR_TICKS * 3 + 4 * S, BAR_TICKS * 3 + 5 * S, 1) // pass 4
  q = recordNote(q, id, 64, BAR_TICKS * 2 - 3, BAR_TICKS * 2 + S, 1) // played early for pass 3
  assert.deepEqual(notes(q, id), [
    [64, 0, 1],
    [60, 4, 1],
  ])
  assert.equal(loopPass(BAR_TICKS * 3 + 1, 1), 3)
  assert.equal(loopPass(-5, 2), 0)
})

test('notes are cut at the loop end; count-in notes before bar 1 are dropped', () => {
  const { p, id } = project(1)
  const q = recordNote(p, id, 60, 14 * S, 20 * S, 1)
  assert.deepEqual(notes(q, id), [[60, 14, 2]])
  assert.equal(recordNote(p, id, 60, -2 * S, -S, 1), p, 'played well before bar 1')
  assert.deepEqual(notes(recordNote(p, id, 60, -3, S, 1), id), [[60, 0, 1]], 'just before bar 1 counts')
})

test('adds to the pattern: same pitch and step replaces, nothing else is removed', () => {
  const { p: p0, id } = project()
  const p = { ...p0, tracks: [addNote(addNote(p0.tracks[0], 60, 0, S), 60, 4 * S, S)] }
  let q = recordNote(p, id, 60, 0, S, 0.3) // same pitch and step: replaced
  q = recordNote(q, id, 60, 2 * S, 8 * S, 1) // would run over the note on step 5: stops before it
  q = recordNote(q, id, 67, 0, S, 1) // another pitch, same step: a chord
  assert.deepEqual(notes(q, id), [
    [60, 0, 1],
    [67, 0, 1],
    [60, 2, 2],
    [60, 4, 1],
  ])
  assert.equal(q.tracks[0].notes.filter((n) => n.startTick === 0 && n.pitch === 60)[0].velocity, 0.3)
})

test('swing is taken out before snapping', () => {
  for (const swing of [0, 0.5, 1]) {
    for (const t of [0, S, 2 * S, 3 * S, 7 * S]) assert.equal(unswingTick(swingTick(t, swing), swing), t, `tick ${t} at swing ${swing}`)
  }
  const { p: p0, id } = project()
  const p = { ...p0, swing: 1 }
  // At full swing the second 16th is heard half a step late; playing it there lands on step 2.
  assert.deepEqual(notes(recordNote(p, id, 60, S + S / 2, 2 * S + S / 2, 1), id), [[60, 1, 1]])
})

test('drum kits record only their rows; input tracks nothing', () => {
  const { project: p, id } = addTrack(createEmptyProject(), 'drum')
  const kit = p.tracks.find((t) => t.id === id)!
  assert.equal(canRecord(kit, 36), true)
  assert.equal(canRecord(kit, 61), false)
  assert.equal(recordNote(p, id!, 61, 0, S, 1), p)
  assert.equal(recordNote(p, id!, 36, 0, S, 1).tracks.find((t) => t.id === id)!.notes.length, 1)
  const input = { ...kit, kind: 'input' } as unknown as Track
  assert.equal(canRecord(input, 36), false)
})

test('each recorded pass is one undo step', () => {
  const { p, id } = project()
  const h = new History()
  let cur = p
  const rec = (pitch: number, start: number, group: string, gesture: number) => {
    const next = recordNote(cur, id, pitch, start, start + S, 1)
    h.record(cur, next, gesture, false, gesture * 5000, undefined, group)
    cur = next
  }
  rec(60, 0, 'rec:1:t:0', 1)
  rec(62, 4 * S, 'rec:1:t:0', 2) // different "gestures", far apart: still the same pass
  rec(64, BAR_TICKS + 8 * S, 'rec:1:t:1', 3)
  assert.equal(h.undo()!.before.tracks[0].notes.length, 2, 'undoing the second pass keeps the first')
  assert.equal(h.undo()!.before.tracks[0].notes.length, 0)
})
