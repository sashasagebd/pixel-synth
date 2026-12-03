import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notesInRange } from '../src/audio/scheduler.ts'
import { addNote } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, type DrumTrack, MAX_DRUM_ROWS, MAX_TRACKS, type Project, samplePlayback } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import {
  addRow,
  addTrack,
  isAudible,
  moveRow,
  moveTrack,
  removeRow,
  removeTrack,
  renameTrack,
  sampleUses,
  silencedBy,
  setKeysTrack,
  setRowSampleOptions,
  setRowSource,
  toggleMute,
  toggleSolo,
} from '../src/state/tracks.ts'

const withTracks = (...kinds: ('synth' | 'drum' | 'input')[]) => {
  let p: Project = createEmptyProject()
  const ids = [p.tracks[0].id]
  for (const k of kinds) {
    const r = addTrack(p, k)
    p = r.project
    ids.push(r.id!)
  }
  return { p, ids }
}
const kit = (p: Project, id: string) => p.tracks.find((t) => t.id === id) as DrumTrack

test('new tracks get the next free name and color', () => {
  const { p } = withTracks('synth', 'drum', 'drum')
  assert.deepEqual(p.tracks.map((t) => t.name), ['Synth 1', 'Synth 2', 'Drums 1', 'Drums 2'])
  assert.deepEqual(p.tracks.map((t) => t.color), [0, 1, 2, 3])
})

test('the track limit is enforced', () => {
  let p = createEmptyProject()
  for (let i = 0; i < 20; i++) p = addTrack(p, 'synth').project
  assert.equal(p.tracks.length, MAX_TRACKS)
  assert.equal(addTrack(p, 'drum').id, null)
})

test('a new drum track starts with a 4-row kit with unique note numbers', () => {
  const { p, ids } = withTracks('drum')
  const rows = kit(p, ids[1]).rows
  assert.deepEqual(rows.map((r) => r.name), ['Kick', 'Snare', 'Hat', 'Clap'])
  assert.equal(new Set(rows.map((r) => r.note)).size, rows.length)
})

test('removing a track moves the keyboard to a neighbour; the last track stays', () => {
  const { p, ids } = withTracks('synth', 'synth')
  const keysOnMiddle = setKeysTrack(p, ids[1])
  const removed = removeTrack(keysOnMiddle, ids[1])
  assert.equal(removed.keysTrackId, ids[2])
  const one = removeTrack(removeTrack(removed, ids[0]), ids[2])
  assert.equal(one.tracks.length, 1)
})

test('reordering and renaming tracks', () => {
  const { p, ids } = withTracks('synth', 'drum')
  assert.deepEqual(moveTrack(p, ids[2], 0).tracks.map((t) => t.id), [ids[2], ids[0], ids[1]])
  assert.equal(renameTrack(p, ids[0], '  Lead  ').tracks[0].name, 'Lead')
  assert.equal(renameTrack(p, ids[0], '   '), p) // blank names are ignored
})

test('mute and solo decide what is heard', () => {
  const { p, ids } = withTracks('synth', 'synth')
  const audible = (q: Project) => q.tracks.map((t) => isAudible(q, t))
  assert.deepEqual(audible(p), [true, true, true])
  assert.deepEqual(audible(toggleMute(p, ids[0])), [false, true, true])
  const solo = toggleSolo(p, ids[1])
  assert.deepEqual(audible(solo), [false, true, false])
  assert.deepEqual(audible(toggleMute(solo, ids[1])), [false, false, false]) // mute beats solo
})

test('the scheduler skips tracks that are not audible, and muted kit rows', () => {
  const { p, ids } = withTracks('drum')
  let q = p
  const k = kit(q, ids[1])
  q = { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? addNote(addNote(t, k.rows[0].note, 0, 24), k.rows[1].note, 0, 24) : t)) }
  q = { ...q, tracks: q.tracks.map((t) => (t.id === ids[0] ? addNote(t, 60, 0, 24) : t)) }
  assert.equal(notesInRange(q, 0, BAR_TICKS).length, 3)
  assert.equal(notesInRange(toggleSolo(q, ids[1]), 0, BAR_TICKS).length, 2)
  const rowMuted = { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? { ...k, notes: (t as DrumTrack).notes, rows: k.rows.map((r, i) => (i === 0 ? { ...r, muted: true } : r)) } : t)) }
  assert.equal(notesInRange(rowMuted, 0, BAR_TICKS).length, 2)
})

test('kit rows: add picks an unused sound and free note; remove takes its notes along', () => {
  const { p, ids } = withTracks('drum')
  let q = addRow(p, ids[1])
  const rows = kit(q, ids[1]).rows
  assert.equal(rows.length, 5)
  assert.equal(new Set(rows.map((r) => r.note)).size, 5)
  assert.ok(!['kick', 'snare', 'hat-closed', 'clap'].includes((rows[4].source as { voice: string }).voice))

  const snare = rows[1]
  q = { ...q, tracks: q.tracks.map((t) => (t.id === ids[1] ? addNote(t, snare.note, 0, 24) : t)) }
  q = removeRow(q, ids[1], snare.id)
  assert.equal(kit(q, ids[1]).rows.length, 4)
  assert.equal(kit(q, ids[1]).notes.length, 0)
})

test('kit rows: duplicates of a sound are allowed, the row limit holds, reorder works', () => {
  const { p, ids } = withTracks('drum')
  let q = p
  for (let i = 0; i < 30; i++) q = addRow(q, ids[1])
  const rows = kit(q, ids[1]).rows
  assert.equal(rows.length, MAX_DRUM_ROWS)
  assert.equal(new Set(rows.map((r) => r.note)).size, MAX_DRUM_ROWS)
  const moved = moveRow(q, ids[1], rows[3].id, 0)
  assert.equal(kit(moved, ids[1]).rows[0].id, rows[3].id)
})

test('a multi-track project with kits round-trips through save/load', () => {
  const { p, ids } = withTracks('drum', 'synth')
  const q = setKeysTrack(toggleSolo(addRow(p, ids[1]), ids[2]), ids[1])
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(q))), q)
})

test('loading fixes a kit with duplicate note numbers and a missing keyboard track', () => {
  const loaded = parseProject({
    version: 1,
    keysTrackId: 'gone',
    tracks: [{
      kind: 'drum', id: 'd', name: 'D',
      rows: [
        { id: 'a', name: 'A', note: 36, source: { kind: 'builtin', voice: 'kick' } },
        { id: 'b', name: 'B', note: 36, source: { kind: 'builtin', voice: 'snare' } }, // duplicate note
        { id: 'c', name: 'C', note: 40, source: { kind: 'builtin', voice: 'theremin' } }, // unknown sound
      ],
    }],
  })
  assert.equal(loaded.keysTrackId, 'd')
  assert.deepEqual((loaded.tracks[0] as DrumTrack).rows.map((r) => r.id), ['a'])
})

// --- Sample rows ---

test('sample playback region: trim, reverse and tune', () => {
  const row = { tune: 0, start: 0.25, end: 0.75, reverse: false }
  assert.deepEqual(samplePlayback(row, 2), { offset: 0.5, duration: 1, rate: 1, reversed: false })
  // Reversed: the same region (0.5..1.5 s of the original) read from the end of the reversed buffer.
  assert.deepEqual(samplePlayback({ ...row, reverse: true }, 2), { offset: 0.5, duration: 1, rate: 1, reversed: true })
  const asym = samplePlayback({ tune: 12, start: 0.1, end: 0.4, reverse: true }, 10)
  assert.ok(Math.abs(asym.offset - 6) < 1e-9 && Math.abs(asym.duration - 3) < 1e-9)
  assert.equal(asym.rate, 2) // an octave up
})

test('sample options are clamped and trim stays ordered', () => {
  const { p, ids } = withTracks('drum')
  const rowId = kit(p, ids[1]).rows[0].id
  const q = setRowSampleOptions(p, ids[1], rowId, { tune: 40, start: 0.9, end: 0.2 })
  const r = kit(q, ids[1]).rows[0]
  assert.equal(r.tune, 12)
  assert.ok(r.end > r.start && r.end <= 1, `${r.start}..${r.end}`)
})

test('counting how many rows use a sample', () => {
  const { p, ids } = withTracks('drum', 'drum')
  const use = (q: Project, trackId: string) =>
    setRowSource(q, trackId, kit(q, trackId).rows[0].id, { kind: 'sample', sampleId: 'smp1' })
  const q = use(use(p, ids[1]), ids[2])
  assert.equal(sampleUses(q, 'smp1'), 2)
  assert.equal(sampleUses(q, 'other'), 0)
})

test('loading fixes broken trim and tune values', () => {
  const loaded = parseProject({
    version: 1,
    tracks: [{ kind: 'drum', id: 'd', rows: [
      { id: 'a', name: 'A', note: 36, source: { kind: 'sample', sampleId: 's' }, tune: 99, start: 0.8, end: 0.1, reverse: 'yes' },
    ] }],
  })
  const r = (loaded.tracks[0] as DrumTrack).rows[0]
  assert.deepEqual([r.tune, r.start, r.end, r.reverse, r.gate], [12, 0, 1, false, false])
})

test('gate is off for new rows and can be switched on', () => {
  const { p, ids } = withTracks('drum')
  const row = kit(p, ids[1]).rows[0]
  assert.equal(row.gate, false)
  assert.equal(kit(setRowSampleOptions(p, ids[1], row.id, { gate: true }), ids[1]).rows[0].gate, true)
})

// --- Input track ---

test('one input track at most; it cannot be the keyboard track', () => {
  const { p, ids } = withTracks('input')
  assert.equal(p.tracks[1].kind, 'input')
  assert.equal(p.tracks[1].name, 'Input 1')
  assert.equal(addTrack(p, 'input').id, null)
  assert.equal(setKeysTrack(p, ids[1]), p)
  const input = p.tracks[1] as Extract<typeof p.tracks[1], { kind: 'input' }>
  assert.deepEqual([input.monitor, input.stereo], [false, false]) // monitoring starts off
})

test('the last note track cannot be removed while an input remains', () => {
  const { p, ids } = withTracks('input')
  assert.equal(removeTrack(p, ids[0]), p)
  assert.equal(removeTrack(p, ids[1]).tracks.length, 1) // removing the input is fine
})

test('removing the keyboard track skips over the input', () => {
  const { p, ids } = withTracks('input', 'synth')
  const q = removeTrack(p, ids[0])
  assert.equal(q.keysTrackId, ids[2])
})

test('input tracks round-trip; a second input and an input keyboard track are fixed on load', () => {
  const { p } = withTracks('input')
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(p))), p)
  const bad = JSON.parse(JSON.stringify(p))
  bad.tracks.push({ ...bad.tracks[1], id: 'second' })
  bad.keysTrackId = bad.tracks[1].id
  bad.tracks[1].gain = 50
  const loaded = parseProject(bad)
  assert.equal(loaded.tracks.filter((t) => t.kind === 'input').length, 1)
  assert.equal(loaded.keysTrackId, p.tracks[0].id)
  assert.equal((loaded.tracks[1] as { gain: number }).gain, 2)
})

test('explains why a track is silent', () => {
  const { p, ids } = withTracks('drum', 'input')
  const input = (q: Project) => q.tracks.find((t) => t.kind === 'input')!
  assert.equal(silencedBy(p, input(p)), null)
  assert.equal(silencedBy(toggleSolo(p, ids[1]), input(p)), 'Drums 1 is soloed (S)')
  assert.match(silencedBy(toggleMute(p, ids[2]), input(toggleMute(p, ids[2])))!, /muted/)
})
