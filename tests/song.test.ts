import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notesInRange } from '../src/audio/scheduler.ts'
import { addNote, selectPattern, setLengthBars, toggleSlide } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, createTrack, type Project, type Track } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { addClip, clipsOf, moveClip, removeClip, resizeClip, setClipPattern, setSongMode, setSongStart, songEndBar } from '../src/state/song.ts'
import { removeTrack } from '../src/state/tracks.ts'

const BAR = BAR_TICKS
const S = BAR / 16
/** A project with one synth track: pattern A = note 60 on step 1 (1 bar), pattern B = note 72 on step 1 (2 bars). */
function setup(): { p: Project; t: Track } {
  const p0 = createEmptyProject()
  let t = addNote(p0.tracks[0], 60, 0, S)
  t = setLengthBars(addNote(selectPattern(t, 1), 72, 0, S), 2)
  t = selectPattern(t, 0)
  return { p: { ...p0, tracks: [t] }, t }
}
const place = (p: Project, trackId: string, bar: number) => addClip(p, trackId, bar).project
const bars = (p: Project, trackId: string) => clipsOf(p.song, trackId).map((c) => [c.startBar, c.bars, c.pattern])

test('placing a clip: the current pattern, one pass long; a taken bar is refused', () => {
  const { p, t } = setup()
  let q = place(p, t.id, 4)
  assert.deepEqual(bars(q, t.id), [[4, 1, 0]])
  assert.equal(addClip(q, t.id, 4).id, null, 'bar 5 is taken')
  q = place(q, t.id, 0)
  assert.deepEqual(bars(q, t.id), [[0, 1, 0], [4, 1, 0]])
  // Pattern B is 2 bars; placed right before another clip it's shortened to fit.
  const tb = selectPattern(q.tracks[0], 1)
  q = place({ ...q, tracks: [tb] }, t.id, 3)
  assert.deepEqual(bars(q, t.id)[1], [3, 1, 1])
})

test('moving and stretching never overlap; stretching repeats the pattern', () => {
  const { p, t } = setup()
  let q = place(place(p, t.id, 0), t.id, 6)
  const [a, b] = clipsOf(q.song, t.id)
  assert.equal(moveClip(q, a.id, 6), q, 'onto another clip: refused')
  q = moveClip(q, a.id, 2)
  assert.deepEqual(bars(q, t.id), [[2, 1, 0], [6, 1, 0]])
  q = resizeClip(q, a.id, 10)
  assert.deepEqual(bars(q, t.id)[0], [2, 4, 0], 'stretched up to the next clip')
  q = resizeClip(q, a.id, 0)
  assert.deepEqual(bars(q, t.id)[0], [2, 1, 0], 'at least one bar')
  q = moveClip(q, b.id, -5)
  assert.deepEqual(bars(q, t.id)[0], [0, 1, 0], 'clamped to the start')
})

test('removing a clip, changing its pattern, the start marker and the end', () => {
  const { p, t } = setup()
  let q = place(place(p, t.id, 0), t.id, 3)
  const [a, b] = clipsOf(q.song, t.id)
  q = setClipPattern(q, b.id, 1)
  assert.equal(clipsOf(q.song, t.id)[1].pattern, 1)
  assert.equal(songEndBar(q.song), 4)
  q = removeClip(q, b.id)
  assert.equal(songEndBar(q.song), 1)
  assert.equal(removeClip(q, b.id), q)
  assert.equal(setSongStart(q, -3).song.startBar, 0)
  assert.equal(clipsOf(q.song, t.id)[0].id, a.id)
})

test('the song survives save and load; bad clips are dropped or fixed', () => {
  const { p, t } = setup()
  const q = setSongMode(setSongStart(place(place(p, t.id, 0), t.id, 2), 2), 'song')
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(q))), q)
  const bad = {
    ...q,
    song: {
      mode: 'weird',
      startBar: -4,
      clips: [
        { id: 'x', trackId: 'nope', pattern: 0, startBar: 0, bars: 1 }, // no such track
        { id: 'y', trackId: t.id, pattern: 99, startBar: 8, bars: 2 },
        { id: 'z', trackId: t.id, pattern: 0, startBar: 9, bars: 2 }, // overlaps y
        { id: 'w', trackId: t.id, startBar: 'x', bars: 1 },
      ],
    },
  }
  const s = parseProject(JSON.parse(JSON.stringify(bad))).song
  assert.equal(s.mode, 'loop')
  assert.equal(s.startBar, 0)
  assert.deepEqual(s.clips.map((c) => [c.id, c.startBar, c.bars, c.pattern]), [['y', 8, 2, 15]])
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify({ ...p, song: undefined }))).song, { clips: [], startBar: 0, mode: 'loop', lanes: [] }, 'older projects')
})

test('deleting a track deletes its clips', () => {
  const { p, t } = setup()
  const drums = createTrack('drum', 'D', 1)
  let q = place(place({ ...p, tracks: [...p.tracks, drums] }, t.id, 0), drums.id, 0)
  q = removeTrack(q, drums.id)
  assert.deepEqual(q.song.clips.map((c) => c.trackId), [t.id])
})

// --- Playing the song ---

const played = (p: Project, from: number, to: number) => notesInRange(p, from, to).map((d) => [d.tick / BAR, d.note.pitch])

test('SONG plays clips where they are, repeating the pattern, with silence between', () => {
  const { p, t } = setup()
  let q = place(p, t.id, 1) // A at bar 2
  q = resizeClip(q, clipsOf(q.song, t.id)[0].id, 3) // A three times: bars 2-4
  q = place({ ...q, tracks: [selectPattern(q.tracks[0], 1)] }, t.id, 6) // B (2 bars) at bar 7
  q = setSongMode(q, 'song')
  assert.deepEqual(played(q, 0, 10 * BAR), [[1, 60], [2, 60], [3, 60], [6, 72]])
})

test('a clip shorter than its pattern cuts it off; notes are cut at the clip end', () => {
  const { p, t } = setup()
  let tb = selectPattern(p.tracks[0], 1) // B: 2 bars
  tb = addNote(tb, 74, BAR + 4 * S, 8 * S) // a long note in B's second bar
  let q = setSongMode(place({ ...p, tracks: [tb] }, t.id, 0), 'song')
  assert.deepEqual(played(q, 0, 4 * BAR), [[0, 72], [1.25, 74]])
  q = resizeClip(q, clipsOf(q.song, t.id)[0].id, 1) // only B's first bar
  assert.deepEqual(played(q, 0, 4 * BAR), [[0, 72]])
  q = resizeClip(q, clipsOf(q.song, t.id)[0].id, 2)
  const longNote = notesInRange(q, 0, 4 * BAR).find((d) => d.note.pitch === 74)!
  assert.equal(longNote.note.durationTicks, 8 * S, 'fits: unchanged')
  // A note running past the clip's end is cut there.
  const tc = addNote(q.tracks[0], 76, BAR + 12 * S, 8 * S) // would end 4 steps after the clip
  const cut = notesInRange({ ...q, tracks: [tc] }, 0, 4 * BAR).find((d) => d.note.pitch === 76)!
  assert.equal(cut.note.durationTicks, 4 * S)
})

test('LOOP mode ignores the song entirely', () => {
  const { p, t } = setup()
  const q = place(p, t.id, 5)
  assert.deepEqual(played(q, 0, 2 * BAR), [[0, 60], [1, 60]])
})

test('mono slides: within a clip they glide, but not into a clip start or past its end', () => {
  const p0 = createEmptyProject()
  let t = p0.tracks[0]
  if (t.kind !== 'synth') return
  t = { ...t, synth: { ...t.synth, mono: true } }
  t = addNote(t, 48, 0, S)
  t = addNote(t, 55, 8 * S, 2 * S)
  t = toggleSlide(t, t.notes[1].id) // the 2nd note slides into the 1st of the next pass
  let q: Project = { ...p0, tracks: [t] }
  q = setSongMode(place(q, t.id, 0), 'song')
  q = resizeClip(q, q.song.clips[0].id, 2)
  const due = notesInRange(q, 0, 4 * BAR).map((d) => [d.tick / S, d.note.pitch, d.note.glideIn ?? false, d.note.durationTicks / S])
  assert.deepEqual(due, [
    [0, 48, false, 1], // clip start: no glide in from before
    [8, 55, false, 8], // slides: held to the next pass
    [16, 48, true, 1], // glides in, inside the clip
    [24, 55, false, 2], // last pass: the slide would cross the clip end, so it plays at its written length
  ])
})
