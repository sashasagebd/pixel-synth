import assert from 'node:assert/strict'
import { test } from 'node:test'
import { glideAt, isMonoTrack, monoHidden, monoNotes } from '../src/audio/mono.ts'
import { Clock, notesInRange, noteTiming, secondsPerTick } from '../src/audio/scheduler.ts'
import { addNote, resizeNote, toggleSlide } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, type Track } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { PRESETS, sanitizeSynth } from '../src/state/sound.ts'

const S = BAR_TICKS / 16 // a 16th step
const mono = (t: Track): Track => (t.kind === 'synth' ? { ...t, synth: { ...t.synth, mono: true } } : t)
const blank = () => mono(createEmptyProject().tracks[0])
/** Adds notes at steps: [step, pitch, steps long, slide?]. */
function track(...notes: [number, number, number?, boolean?][]): Track {
  let t = blank()
  for (const [step, pitch, len = 1, slide] of notes) {
    t = addNote(t, pitch, step * S, len * S)
    if (slide) t = toggleSlide(t, t.notes[t.notes.length - 1].id)
  }
  return t
}
const summary = (t: Track) => monoNotes(t).map((n) => [n.startTick / S, n.pitch, n.durationTicks / S, n.glideIn ? 'in' : '', n.holdToNext ? 'hold' : ''])

// --- Data ---

test('MONO and GLIDE default off/60 ms, and old projects load unchanged', () => {
  const s = sanitizeSynth({ wave: 'square' })
  assert.equal(s.mono, false)
  assert.equal(s.glide, 0.06)
  assert.equal(sanitizeSynth({ mono: 'yes' }).mono, false, 'only a real true turns mono on')
  assert.equal(sanitizeSynth({ glide: 99 }).glide, 1, 'clamped')
})

test('slide survives save and load, and notes without it stay without it', () => {
  const t = track([0, 48, 1, true], [4, 51])
  const p = { ...createEmptyProject(), tracks: [t] }
  const back = parseProject(JSON.parse(JSON.stringify(p)))
  assert.deepEqual(back.tracks[0], t)
  assert.equal('slide' in back.tracks[0].notes[1], false)
  assert.equal(parseProject(JSON.parse(JSON.stringify({ ...p, tracks: [{ ...t, notes: [{ ...t.notes[0], slide: 'x' }] }] }))).tracks[0].notes[0].slide, undefined)
})

test('toggling slide, and lengthening a slide note keeps its slide', () => {
  let t = track([0, 48])
  const id = t.notes[0].id
  t = toggleSlide(t, id)
  assert.equal(t.notes[0].slide, true)
  t = resizeNote(t, id, 3 * S)
  assert.equal(t.notes[0].durationTicks, 3 * S)
  assert.equal(t.notes[0].slide, true)
  t = toggleSlide(t, t.notes[0].id)
  assert.equal('slide' in t.notes[0], false)
})

test('there is an Acid Bass preset that is mono (the only mono SUB preset)', () => {
  assert.equal(PRESETS.find((p) => p.name === 'Acid Bass')?.params.mono, true)
  assert.ok(PRESETS.filter((p) => p.name !== 'Acid Bass' && p.params.engine === 'sub').every((p) => !p.params.mono))
})

// --- What a mono track plays ---

test('mono: each note is cut off when the next starts', () => {
  assert.deepEqual(summary(track([0, 48, 6], [4, 50, 1])), [
    [0, 48, 4, '', ''],
    [4, 50, 1, '', ''],
  ])
})

test('a slide note holds into the next, which glides in', () => {
  assert.deepEqual(summary(track([0, 48, 1, true], [4, 55], [8, 50])), [
    [0, 48, 4, '', 'hold'],
    [4, 55, 1, 'in', ''],
    [8, 50, 1, '', ''],
  ])
})

test('a slide on the last note glides across the loop end into the first', () => {
  assert.deepEqual(summary(track([2, 48], [12, 55, 1, true])), [
    [2, 48, 1, 'in', ''],
    [12, 55, 6, '', 'hold'], // 12 -> 16 (loop end) -> 2
  ])
})

test('a slide with no other note to go to plays normally', () => {
  assert.deepEqual(summary(track([0, 48, 2, true])), [[0, 48, 2, '', '']])
})

test('a chord step plays only its highest note; the others are dimmed', () => {
  const t = track([0, 48], [0, 55], [0, 52], [4, 50])
  assert.deepEqual(summary(t).map((n) => n.slice(0, 2)), [[0, 55], [4, 50]])
  assert.deepEqual([...monoHidden(t)].sort(), t.notes.filter((n) => n.pitch === 48 || n.pitch === 52).map((n) => n.id).sort())
})

test('poly tracks are untouched: every note plays as written', () => {
  let t = track([0, 48, 6, true], [0, 55], [4, 50])
  t = t.kind === 'synth' ? { ...t, synth: { ...t.synth, mono: false } } : t
  assert.equal(isMonoTrack(t), false)
  assert.equal(monoHidden(t).size, 0)
  const due = notesInRange({ ...createEmptyProject(), tracks: [t] }, 0, BAR_TICKS)
  assert.deepEqual(due.map((d) => [d.note.pitch, d.note.durationTicks / S, d.note.glideIn ?? false]), [[48, 6, false], [55, 1, false], [50, 1, false]])
})

test('the scheduler books mono notes with their glides, every loop', () => {
  const t = track([0, 48, 1, true], [8, 55])
  const due = notesInRange({ ...createEmptyProject(), tracks: [t] }, 0, 2 * BAR_TICKS)
  assert.deepEqual(due.map((d) => [d.tick / S, d.note.pitch, d.note.glideIn ?? false]), [[0, 48, false], [8, 55, true], [16, 48, false], [24, 55, true]])
})

test('with swing, a held note lasts exactly until the swung start of the next', () => {
  const clock = new Clock()
  clock.bpm = 120
  const t = track([0, 48, 1, true], [1, 55]) // next note on the 2nd 16th, which swing delays
  const due = notesInRange({ ...createEmptyProject(), tracks: [t] }, 0, BAR_TICKS)
  const a = noteTiming(clock, due[0], 0.5)
  const b = noteTiming(clock, due[1], 0.5)
  assert.ok(Math.abs(a.time + a.duration - b.time) < 1e-9, 'no gap before the glide')
  assert.ok(b.time > S * secondsPerTick(120), 'the second note is swung later')
  const plain = noteTiming(clock, due[1], 0.5)
  assert.ok(Math.abs(plain.duration - 1 * S * secondsPerTick(120)) < 1e-9, 'ordinary notes keep their written length')
})

test('glide pitch: holds, ramps exponentially, then holds the target', () => {
  const g = { from: 100, to: 400, start: 1, end: 2 }
  assert.equal(glideAt(g, 0.5), 100)
  assert.ok(Math.abs(glideAt(g, 1.5) - 200) < 1e-9, 'halfway in time is halfway in pitch (an octave of two)')
  assert.equal(glideAt(g, 3), 400)
  assert.equal(glideAt({ from: 100, to: 100, start: 1, end: 1 }, 1), 100, 'a steady pitch')
})
