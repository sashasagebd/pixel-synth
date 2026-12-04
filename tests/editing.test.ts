import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeChange } from '../src/state/history.ts'
import { clearPattern, copyNotes, duplicateNotes, pasteNotes, shiftPattern, transposePattern } from '../src/state/noteEdit.ts'
import { addNote, patternName, setLengthBars, setPatternName } from '../src/state/pattern.ts'
import { BAR_TICKS, type Clip, createEmptyProject, type Project, type Track } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { addClip, copyClips, copyClipsBy, deleteBar, duplicateClips, insertBar, moveClips, pasteClips, placeClips } from '../src/state/song.ts'
import { addTrack } from '../src/state/tracks.ts'

const S = BAR_TICKS / 16
const synth = (bars = 1): Track => setLengthBars(createEmptyProject().tracks[0], bars)
const shape = (t: Track) => t.notes.map((n) => [n.pitch, n.startTick / S, n.durationTicks / S]).sort((a, b) => a[1] - b[1] || a[0] - b[0])

test('copy and paste notes: same times, new ids, into another pattern or track', () => {
  const t = addNote(addNote(synth(), 60, S * 2, S), 64, S * 4, S * 2)
  const ids = new Set(t.notes.map((n) => n.id))
  const copied = copyNotes(t, ids)
  const other = addNote(synth(), 67, 0, S)
  const { track, ids: pasted } = pasteNotes(other, copied)
  assert.deepEqual(shape(track), [
    [67, 0, 1],
    [60, 2, 1],
    [64, 4, 2],
  ])
  assert.equal(pasted.size, 2)
  assert.ok([...pasted].every((id) => !ids.has(id)))
  // Into a shorter pattern: notes past its end are left out.
  const short = { ...synth(), lengthBars: 1 }
  const far = copyNotes(addNote(synth(2), 60, BAR_TICKS + S, S), new Set([addNote(synth(2), 60, BAR_TICKS + S, S).notes[0].id]))
  assert.equal(pasteNotes(short, far).ids.size, 0)
})

test('duplicate: right after itself, by its length rounded to the grid', () => {
  const t = addNote(addNote(synth(2), 60, 0, S), 64, S * 2, S) // spans 3 steps
  const ids = new Set(t.notes.map((n) => n.id))
  const step = duplicateNotes(t, ids, S)
  assert.deepEqual(shape(step.track), [
    [60, 0, 1],
    [64, 2, 1],
    [60, 3, 1],
    [64, 5, 1],
  ])
  const beat = duplicateNotes(t, ids, S * 4)
  assert.deepEqual(shape(beat.track).slice(2), [
    [60, 4, 1],
    [64, 6, 1],
  ])
})

test('shift wraps around the pattern; transpose stays in range; clear', () => {
  const t = addNote(addNote(synth(), 60, 0, S), 62, S * 15, S)
  assert.deepEqual(shape(shiftPattern(t, S)), [
    [62, 0, 1],
    [60, 1, 1],
  ])
  assert.deepEqual(shape(shiftPattern(t, -S)), [
    [60, 15, 1],
    [62, 14, 1],
  ].sort((a, b) => a[1] - b[1]))
  assert.deepEqual(shape(transposePattern(t, 12)).map((n) => n[0]), [72, 74])
  assert.deepEqual(shape(transposePattern(t, 100)).map((n) => n[0]), [125, 127])
  assert.equal(clearPattern(t).notes.length, 0)
  const empty = clearPattern(t)
  assert.equal(clearPattern(empty), empty, 'already empty: unchanged')
})

test('pattern names: set, clear, saved, and named for undo', () => {
  const p = createEmptyProject()
  const t = setPatternName(p.tracks[0], 2, '  Chorus part long name  ')
  assert.equal(patternName(t, 2), 'Chorus part', 'cut to 12 characters, no trailing space')
  assert.equal(patternName(t, 0), '')
  assert.deepEqual(setPatternName(t, 2, '').patternNames, [])
  const q = { ...p, tracks: [t] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(q))), q)
  assert.deepEqual(parseProject({ ...JSON.parse(JSON.stringify(q)), tracks: [{ ...JSON.parse(JSON.stringify(t)), patternNames: [5, 'x'] }] }).tracks[0].patternNames, ['', 'x'])
  assert.equal(describeChange(p, q)?.label, 'NAME PATTERN (SYNTH 1)')
})

/** A project with two synth tracks and clips: track 1 at bars 0-1 and 4-5, track 2 at 0-3. */
function song(): { p: Project; a: string; b: string } {
  const p0 = createEmptyProject()
  const two = addTrack(p0, 'synth').project
  const [a, b] = two.tracks.map((t) => t.id)
  let p = two
  for (const [t, bar] of [[a, 0], [a, 4], [b, 0]] as const) p = addClip(p, t, bar).project
  p = { ...p, song: { ...p.song, clips: p.song.clips.map((c) => (c.trackId === b ? { ...c, bars: 4 } : { ...c, bars: 2 })) } }
  return { p, a, b }
}
const lanes = (p: Project, id: string) =>
  p.song.clips
    .filter((c) => c.trackId === id)
    .map((c) => [c.startBar, c.bars])
    .sort((x, y) => x[0] - y[0])

test('moving several clips as a group, as far as they fit', () => {
  const { p, a, b } = song()
  const originals = p.song.clips.filter((c) => c.startBar === 0) // first clip of each lane
  const moved = moveClips(p, originals, 1)
  assert.deepEqual(lanes(moved, a), [
    [1, 2],
    [4, 2],
  ])
  assert.deepEqual(lanes(moved, b), [[1, 4]])
  // Lane a's next clip is at bar 4: 3 bars would overlap it, so the group goes 2.
  assert.deepEqual(lanes(moveClips(p, originals, 3), a), [
    [2, 2],
    [4, 2],
  ])
  // Free room further on is fine (as for a single clip).
  assert.deepEqual(lanes(moveClips(p, originals, 9), a), [
    [4, 2],
    [9, 2],
  ])
  assert.equal(moveClips(p, originals, -3), p, 'already at the start')
})

test('Alt-drag copies; duplicate and paste replace what is in the way', () => {
  const { p, a, b } = song()
  const first = p.song.clips.filter((c) => c.trackId === a && c.startBar === 0)
  const copied = copyClipsBy(p, first, 2)
  assert.deepEqual(lanes(copied.project, a), [
    [0, 2],
    [2, 2],
    [4, 2],
  ])
  // Duplicate lane b's 4-bar clip: lands at bars 4-7.
  const dup = duplicateClips(p, new Set(p.song.clips.filter((c) => c.trackId === b).map((c) => c.id)))
  assert.deepEqual(lanes(dup.project, b), [
    [0, 4],
    [4, 4],
  ])
  // Paste lane a's clips (0 and 4) at bar 1: clips running into the pasted ones are cut short.
  const clip = copyClips(p, new Set(p.song.clips.filter((c) => c.trackId === a).map((c) => c.id)))
  const pasted = pasteClips(p, clip, 1)
  assert.deepEqual(lanes(pasted.project, a), [
    [0, 1],
    [1, 2],
    [4, 1],
    [5, 2],
  ])
  // A clip starting inside a pasted one is replaced.
  assert.deepEqual(lanes(pasteClips(p, clip, 3).project, a), [
    [0, 2],
    [3, 2],
    [7, 2],
  ])
  assert.equal(pasted.ids.length, 2)
  assert.equal(placeClips(p, [{ trackId: 'nope', pattern: 0, startBar: 0, bars: 1 } as Omit<Clip, 'id'>]).project, p)
})

test('+BAR and -BAR at the marker', () => {
  const { p, a, b } = song()
  const ins = insertBar(p, 1)
  assert.deepEqual(lanes(ins, a), [
    [0, 1],
    [2, 1],
    [5, 2],
  ])
  assert.deepEqual(lanes(ins, b), [
    [0, 1],
    [2, 3],
  ])
  const del = deleteBar(p, 1)
  assert.deepEqual(lanes(del, a), [
    [0, 1],
    [3, 2],
  ])
  assert.deepEqual(lanes(del, b), [[0, 3]])
  assert.equal(insertBar(p, 50), p, 'nothing after: nothing changes')
})

test('a snapped group that cannot move a whole step stays on the grid', async () => {
  const { moveNotes } = await import('../src/state/noteEdit.ts')
  const t = addNote(addNote(synth(), 60, 0, S), 62, S * 15, S) // the last note is on the last step
  const ids = new Set(t.notes.map((n) => n.id))
  assert.equal(shape(moveNotes(t, t.notes, ids, S, 0, S)).every(([, start]) => Number.isInteger(start)), true)
  assert.deepEqual(shape(moveNotes(t, t.notes, ids, S, 0, S)), shape(t), 'no room for a step: stays')
  assert.deepEqual(shape(moveNotes(t, t.notes, ids, S, 0, 1)).map((n) => n[1] * S), [S - 1, S * 15 + S - 1], 'free: as far as it goes')
})
