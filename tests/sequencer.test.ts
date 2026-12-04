import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Clock, notesInRange, secondsPerTick, swingTick } from '../src/audio/scheduler.ts'
import { addNote, cycleVelocity, noteCovering, noteStartingIn, removeNote, resizeNote, setLengthBars, stepsPerBar, VELOCITY } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, PPQ, type Project, type Track } from '../src/state/project.ts'

const S16 = PPQ / 4 // one 16th step in ticks
const blank = (): Track => createEmptyProject().tracks[0]
const project = (...tracks: Track[]): Project => ({ ...createEmptyProject(), tracks })

// --- Pattern editing ---

test('steps per bar for each resolution', () => {
  assert.deepEqual(['8n', '16n', '8t', '16t'].map((r) => stepsPerBar(r as never)), [8, 16, 12, 24])
})

test('adding, finding and removing a note', () => {
  let t = addNote(blank(), 60, 2 * S16, S16)
  const n = noteStartingIn(t, 60, 2 * S16, 3 * S16)!
  assert.equal(n.velocity, VELOCITY.normal)
  assert.equal(noteStartingIn(t, 61, 2 * S16, 3 * S16), undefined) // other pitch
  t = removeNote(t, n.id)
  assert.equal(t.notes.length, 0)
})

test('chords: several pitches on one step', () => {
  let t = blank()
  for (const p of [60, 64, 67]) t = addNote(t, p, 0, S16)
  assert.equal(t.notes.length, 3)
})

test('a tied note covers the steps it spans', () => {
  const t = addNote(blank(), 60, 0, 4 * S16)
  assert.ok(noteCovering(t, 60, 3 * S16))
  assert.equal(noteCovering(t, 60, 4 * S16), undefined)
})

test('a new note trims or replaces overlapping notes of the same pitch', () => {
  let t = addNote(blank(), 60, 0, 8 * S16) // long note
  t = addNote(t, 60, 4 * S16, S16) // lands in its middle
  const notes = [...t.notes].sort((a, b) => a.startTick - b.startTick)
  assert.deepEqual(notes.map((n) => [n.startTick, n.durationTicks]), [[0, 4 * S16], [4 * S16, S16]])
  t = addNote(t, 60, 0, 8 * S16) // covers both: they're replaced
  assert.equal(t.notes.length, 1)
})

test('velocity cycles soft -> normal -> accent -> soft', () => {
  let t = addNote(blank(), 60, 0, S16) // normal
  const id = t.notes[0].id
  const seen: number[] = []
  for (let i = 0; i < 3; i++) {
    t = cycleVelocity(t, id)
    seen.push(t.notes[0].velocity)
  }
  assert.deepEqual(seen, [VELOCITY.accent, VELOCITY.soft, VELOCITY.normal])
})

test('pattern length is clamped to 1..999 bars', () => {
  assert.equal(setLengthBars(blank(), 0).lengthBars, 1)
  assert.equal(setLengthBars(blank(), 9).lengthBars, 9)
  assert.equal(setLengthBars(blank(), 5000).lengthBars, 999)
})

// --- Scheduling ---

test('notes repeat every loop of their track', () => {
  const t = addNote(blank(), 60, S16, S16) // 1-bar track, note on step 2
  const due = notesInRange(project(t), 0, 3 * BAR_TICKS)
  assert.deepEqual(due.map((d) => d.tick), [S16, BAR_TICKS + S16, 2 * BAR_TICKS + S16])
})

test('the range is half-open: a note exactly at `to` waits for the next pump', () => {
  const t = addNote(blank(), 60, S16, S16)
  assert.equal(notesInRange(project(t), 0, S16).length, 0)
  assert.equal(notesInRange(project(t), S16, 2 * S16).length, 1)
})

test('consecutive pumps never double-book or skip a note', () => {
  let t = blank()
  for (let s = 0; s < 16; s++) t = addNote(t, 60, s * S16, S16)
  const ticks: number[] = []
  let from = 0
  for (const to of [7, 30, 31, 100, 250, 384, 500, 768]) {
    ticks.push(...notesInRange(project(t), from, to).map((d) => d.tick))
    from = to
  }
  assert.deepEqual(ticks, Array.from({ length: 32 }, (_, i) => i * S16))
})

test('tracks of different lengths loop independently', () => {
  const one = addNote({ ...blank(), id: 'a', lengthBars: 1 }, 60, 0, S16)
  const two = addNote({ ...blank(), id: 'b', lengthBars: 2 }, 48, 0, S16)
  const due = notesInRange(project(one, two), 0, 4 * BAR_TICKS)
  assert.deepEqual(due.filter((d) => d.track.id === 'a').map((d) => d.tick / BAR_TICKS), [0, 1, 2, 3])
  assert.deepEqual(due.filter((d) => d.track.id === 'b').map((d) => d.tick / BAR_TICKS), [0, 2])
})

test('notes past a shortened track and muted tracks are not played', () => {
  let t = addNote({ ...blank(), lengthBars: 2 }, 60, BAR_TICKS + S16, S16) // in bar 2
  t = setLengthBars(t, 1)
  assert.equal(notesInRange(project(t), 0, 4 * BAR_TICKS).length, 0)
  const muted = { ...addNote(blank(), 60, 0, S16), muted: true }
  assert.equal(notesInRange(project(muted), 0, BAR_TICKS).length, 0)
})

test('swing delays only the off-beat 16ths', () => {
  assert.equal(swingTick(0, 1), 0)
  assert.equal(swingTick(S16, 1), S16 + S16 / 2)
  assert.equal(swingTick(S16, 0.5), S16 + S16 / 4)
  assert.equal(swingTick(2 * S16, 1), 2 * S16)
  assert.equal(swingTick(S16, 0), S16)
})

test('tick/time conversion at a tempo', () => {
  const c = new Clock()
  c.bpm = 120
  c.anchorTime = 10
  assert.equal(c.timeOf(PPQ), 10.5) // one beat at 120 BPM = 0.5 s
  assert.equal(c.tickAt(11), 2 * PPQ)
  assert.equal(secondsPerTick(60), 1 / PPQ)
})

test('a tempo change keeps the current position and changes only what follows', () => {
  const c = new Clock()
  c.bpm = 120
  c.anchorTime = 0
  c.setBpm(60, 1) // at t=1s we are at beat 2
  assert.equal(c.tickAt(1), 2 * PPQ) // no jump
  assert.equal(c.timeOf(3 * PPQ), 2) // next beat now takes 1 s
})

test('resizing a note keeps start, pitch and velocity, and trims what it now overlaps', () => {
  let t = addNote(blank(), 60, 0, S16, VELOCITY.accent)
  t = addNote(t, 60, 2 * S16, S16)
  t = resizeNote(t, noteStartingIn(t, 60, 0, 1)!.id, 4 * S16)
  assert.equal(t.notes.length, 1)
  assert.deepEqual([t.notes[0].startTick, t.notes[0].durationTicks, t.notes[0].velocity], [0, 4 * S16, VELOCITY.accent])
})
