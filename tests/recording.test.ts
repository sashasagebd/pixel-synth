import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barsForSeconds, barsUntil, inCountIn, planTake, takeFrames } from '../src/audio/recordPlan.ts'
import { notesInRange } from '../src/audio/scheduler.ts'
import { addNote } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, MAX_TRACKS, PPQ } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { addTakeTrack, nextTakeName } from '../src/state/tracks.ts'

const BAR = BAR_TICKS

// --- In-time takes ---

test('from stopped: the count-in is the bar before bar 1, and recording starts on bar 1', () => {
  for (const bars of [1, 2, 4] as const) {
    const p = planTake(bars, false, 12345) // position is ignored when stopped
    assert.equal(p.countInTick, -BAR)
    assert.equal(p.startTick, 0)
    assert.equal(p.endTick, bars * BAR)
  }
})

test('count-in clicks fall on each beat of the count-in bar', () => {
  assert.deepEqual(planTake(1, false, 0).clicks, [-BAR, -BAR + PPQ, -BAR + 2 * PPQ, -BAR + 3 * PPQ])
  assert.deepEqual(planTake(1, true, 10).clicks, [BAR, BAR + PPQ, BAR + 2 * PPQ, BAR + 3 * PPQ])
})

test('while playing, a 1-bar take records the bar right after the count-in', () => {
  const p = planTake(1, true, 2.5 * BAR) // pressed mid bar 3
  assert.deepEqual([p.countInTick, p.startTick, p.endTick], [3 * BAR, 4 * BAR, 5 * BAR])
})

test('pressing REC exactly on a bar line still gets a full count-in bar', () => {
  const p = planTake(1, true, 2 * BAR)
  assert.deepEqual([p.countInTick, p.startTick], [3 * BAR, 4 * BAR])
})

test('longer takes wait for a bar that lines up with their length', () => {
  // 2-bar take pressed in bar 1: count-in bar 2, start bar 3 (index 2).
  assert.equal(planTake(2, true, 10).startTick, 2 * BAR)
  // Pressed in bar 2: count-in bar 3, earliest bar 4 (index 3) isn't even, so bar 5.
  assert.equal(planTake(2, true, BAR + 10).startTick, 4 * BAR)
  // 4-bar take pressed in bar 2: count-in bar 3, wait until bar 5.
  assert.equal(planTake(4, true, BAR + 10).startTick, 4 * BAR)
  // 4-bar take pressed in bar 4: count-in bar 5, then wait for bar 9.
  const p = planTake(4, true, 3 * BAR + 10)
  assert.deepEqual([p.countInTick, p.startTick, p.endTick], [4 * BAR, 8 * BAR, 12 * BAR])
  for (const bars of [1, 2, 4] as const) {
    for (let pos = 0; pos < 16 * BAR; pos += 37) {
      const t = planTake(bars, true, pos)
      assert.equal(t.startTick % (bars * BAR), 0, 'starts where its loop starts')
      assert.ok(t.startTick >= t.countInTick + BAR, 'never cuts the count-in short')
      assert.ok(t.startTick - (t.countInTick + BAR) < bars * BAR, 'waits less than one take length')
    }
  }
})

test('countdown and count-in checks', () => {
  const p = planTake(4, true, 3 * BAR + 10) // count-in 4*BAR, start 8*BAR
  assert.ok(inCountIn(p, 4 * BAR) && !inCountIn(p, 5 * BAR))
  assert.equal(barsUntil(p, 5 * BAR), 3)
  assert.equal(barsUntil(p, 7.5 * BAR), 1)
  assert.equal(barsUntil(p, 8 * BAR), 0)
})

test('the recorded frames are shifted later by the latency', () => {
  assert.deepEqual(takeFrames(1, 3, 0, 48000), { from: 48000, to: 144000 })
  assert.deepEqual(takeFrames(1, 3, 0.04, 48000), { from: 49920, to: 145920 })
})

test('a free take on a kit loops at enough bars to fit', () => {
  // 120 BPM: a bar is 2 s.
  assert.equal(barsForSeconds(0.3, 120), 1)
  assert.equal(barsForSeconds(2, 120), 1)
  assert.equal(barsForSeconds(2.1, 120), 2)
  assert.equal(barsForSeconds(5, 120), 3)
  assert.equal(barsForSeconds(60, 120), 30) // patterns can be long (Milestone 21)
})

// --- Transport starting before bar 1 (count-in) ---

test('nothing plays before tick 0, and bar 1 still plays when the range crosses it', () => {
  let t = createEmptyProject().tracks[0]
  t = addNote(t, 60, 0, 24)
  t = addNote(t, 64, BAR - 24, 24)
  const project = { ...createEmptyProject(), tracks: [t] }
  assert.deepEqual(notesInRange(project, -BAR, 0), [])
  assert.deepEqual(notesInRange(project, -BAR, -10), [])
  assert.deepEqual(notesInRange(project, -10, 10).map((d) => d.tick), [0])
})

// --- Putting a take on a kit ---

test('PUT ON KIT adds a drum track that loops the take from step 1 at its length', () => {
  const before = createEmptyProject()
  const { project, id } = addTakeTrack(before, 'sTAKE', 'REC 1', 2)
  assert.ok(id)
  assert.deepEqual(project.tracks.slice(0, -1), before.tracks, 'existing tracks are unchanged')
  const kit = project.tracks.at(-1)!
  assert.equal(kit.kind, 'drum')
  if (kit.kind !== 'drum') return
  assert.equal(kit.name, 'REC 1')
  assert.equal(kit.lengthBars, 2)
  assert.equal(kit.rows.length, 1)
  assert.deepEqual(kit.rows[0].source, { kind: 'sample', sampleId: 'sTAKE' })
  assert.equal(kit.rows[0].gate, false, 'one-shot: plays the whole take')
  assert.equal(kit.notes.length, 1)
  assert.equal(kit.notes[0].startTick, 0)
  assert.equal(kit.notes[0].pitch, kit.rows[0].note)
  assert.equal(kit.notes[0].velocity, 1, 'full level: plays as recorded')
  // It plays at the start of every loop of its own length.
  assert.deepEqual(notesInRange(project, 0, 6 * BAR).filter((d) => d.track.id === id).map((d) => d.tick), [0, 2 * BAR, 4 * BAR])
  // It survives a save and load.
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).tracks.at(-1), kit)
})

test('PUT ON KIT respects the track limit', () => {
  let p = createEmptyProject()
  while (p.tracks.length < MAX_TRACKS) p = addTakeTrack(p, 's', `T${p.tracks.length}`, 1).project
  const full = addTakeTrack(p, 's', 'REC 99', 1)
  assert.equal(full.id, null)
  assert.equal(full.project, p)
})

test('take names count up past names already used by tracks or samples', () => {
  const p = addTakeTrack(createEmptyProject(), 's', 'REC 1', 1).project
  assert.equal(nextTakeName(createEmptyProject(), []), 'REC 1')
  assert.equal(nextTakeName(p, []), 'REC 2')
  assert.equal(nextTakeName(p, ['REC 2', 'REC 4']), 'REC 3')
})
