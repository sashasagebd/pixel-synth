import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MidiFileError, readMidi, writeMidi, type MidiSong } from '../src/io/midiFile.ts'
import { importMidiSong, projectToMidi } from '../src/state/midiSong.ts'
import { addNote } from '../src/state/pattern.ts'
import { BAR_TICKS, createEmptyProject, createTrack, MAX_BARS, type Project } from '../src/state/project.ts'
import { parseMidiMessage } from '../src/midi/midi.ts'
import { parseLinks, withLink } from '../src/midi/midiLearn.ts'
import { setSetting } from '../src/state/automation.ts'
import { SYNTH_PARAMS } from '../src/state/sound.ts'

const song: MidiSong = {
  ppq: 96,
  bpm: 100,
  parts: [
    { name: 'Lead', channel: 0, notes: [{ tick: 0, duration: 48, pitch: 60, velocity: 0.8 }, { tick: 96, duration: 96, pitch: 64, velocity: 0.5 }] },
    { name: 'Beat', channel: 9, notes: [{ tick: 0, duration: 24, pitch: 36, velocity: 1 }, { tick: 96, duration: 24, pitch: 38, velocity: 1 }, { tick: 96, duration: 24, pitch: 42, velocity: 0.6 }] },
  ],
}

test('MIDI files: what is written reads back (notes, tempo, names, channels)', () => {
  const back = readMidi(writeMidi(song))
  assert.equal(back.ppq, 96)
  assert.equal(back.bpm, 100)
  assert.deepEqual(back.parts.map((x) => [x.name, x.channel]), [['Lead', 0], ['Beat', 9]])
  const round = (x: number) => Math.round(x * 127) / 127
  for (const [i, part] of song.parts.entries()) {
    assert.deepEqual(
      back.parts[i].notes.map((n) => [n.tick, n.duration, n.pitch, n.velocity]),
      part.notes.map((n) => [n.tick, n.duration, n.pitch, round(n.velocity)]).sort((a, b) => a[0] - b[0] || a[2] - b[2]),
    )
  }
})

test('MIDI files: running status, note-on with velocity 0, format 0 with several channels, other timing', () => {
  // Format 0, 480 per beat, one track: running status note-ons on channels 1 and 10, then offs as velocity-0 note-ons.
  const trk = [0x00, 0x90, 60, 100, 0x00, 64, 90, 0x00, 0x99, 36, 127, 0x83, 0x60, 0x90, 60, 0, 0x00, 64, 0, 0x00, 0x99, 36, 0, 0x00, 0xff, 0x2f, 0x00]
  const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk])
  const s = readMidi(bytes)
  assert.equal(s.ppq, 480)
  assert.equal(s.bpm, 120) // no tempo: the default
  assert.deepEqual(s.parts.map((x) => x.channel), [0, 9])
  assert.deepEqual(s.parts[0].notes.map((n) => [n.pitch, n.tick, n.duration]), [[60, 0, 480], [64, 0, 480]])
})

test('MIDI files: not MIDI, damaged, or SMPTE-timed files are refused in plain words', () => {
  assert.throws(() => readMidi(new Uint8Array([1, 2, 3])), MidiFileError)
  assert.throws(() => readMidi(new TextEncoder().encode('hello this is not a midi file')), /isn't a MIDI file/)
  const ok = writeMidi(song)
  assert.throws(() => readMidi(ok.subarray(0, ok.length - 10)), /damaged/)
  const smpte = ok.slice()
  smpte[12] = 0xe7
  assert.throws(() => readMidi(smpte), /SMPTE/)
})

test('import: one new track per part, a kit for channel 10, one long pattern each with a clip', () => {
  const p = createEmptyProject()
  const long: MidiSong = { ...song, parts: [{ ...song.parts[0], notes: [...song.parts[0].notes, { tick: 96 * 4 * 9 + 10, duration: 96, pitch: 67, velocity: 0.7 }] }, song.parts[1]] }
  const r = importMidiSong(p, long)
  assert.equal(r.added, 2)
  assert.deepEqual(r.problems, [])
  assert.equal(r.project.bpm, 100, 'an empty project takes the file tempo')
  assert.equal(r.tempo.used, true)
  const [, lead, beat] = r.project.tracks
  assert.equal(lead.kind, 'synth')
  assert.equal(lead.name, 'Lead')
  assert.equal(lead.lengthBars, 10, 'one long pattern')
  assert.equal(beat.kind, 'drum')
  if (beat.kind === 'drum') assert.deepEqual(beat.rows.map((x) => [x.note, x.name, x.source.kind === 'builtin' && x.source.voice]), [[36, 'Kick', 'kick'], [38, 'Snare', 'snare'], [42, 'Hat', 'hat-closed']])
  assert.deepEqual(r.project.song.clips.map((c) => [c.trackId, c.startBar, c.bars]), [[lead.id, 0, 10], [beat.id, 0, 1]])
  // A project with notes keeps its tempo.
  const busy = { ...p, tracks: [addNote(p.tracks[0], 60, 0, 24)] }
  assert.equal(importMidiSong(busy, song).project.bpm, busy.bpm)
})

test('import: the track limit, overlapping notes of one pitch, other timing', () => {
  const p = createEmptyProject()
  const many: MidiSong = { ppq: 480, bpm: 120, parts: Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, channel: 0, notes: [{ tick: 0, duration: 960, pitch: 60, velocity: 0.5 }, { tick: 480, duration: 480, pitch: 60, velocity: 0.5 }] })) }
  const r = importMidiSong(p, many)
  assert.equal(r.added, 15)
  assert.match(r.problems[0], /5 parts left out/)
  const t = r.project.tracks[1]
  assert.deepEqual(t.notes.map((n) => [n.startTick, n.durationTicks]), [[0, 96], [96, 96]], 'scaled to 96 per beat; the first cut where the second starts')
  const far = importMidiSong(p, { ppq: 96, bpm: 120, parts: [{ name: 'x', channel: 0, notes: [{ tick: MAX_BARS * BAR_TICKS + 5, duration: 10, pitch: 60, velocity: 1 }, { tick: 0, duration: 10, pitch: 60, velocity: 1 }] }] })
  assert.match(far.problems.join(), /after bar 999/)
})

test('export: what plays, one part per track, drums on channel 10; nothing to play gives null', () => {
  let p: Project = createEmptyProject()
  assert.equal(projectToMidi(p), null)
  const kit = createTrack('drum', 'Kit', 1)
  p = { ...p, tracks: [addNote(p.tracks[0], 60, 0, 48), addNote(kit, 36, 96, 24)] }
  const s = projectToMidi(p)!
  assert.deepEqual(s.parts.map((x) => [x.name, x.channel, x.notes.length]), [['Synth 1', 0, 1], ['Kit', 9, 1]])
  assert.equal(s.bpm, p.bpm)
  // Back in: the same notes.
  const again = importMidiSong(createEmptyProject(), readMidi(writeMidi(s)))
  assert.deepEqual(again.project.tracks[1].notes.map((n) => [n.pitch, n.startTick, n.durationTicks]), [[60, 0, 48]])
})

test('knob learn: CC messages, links replace each other, stored links are checked', () => {
  assert.deepEqual(parseMidiMessage(new Uint8Array([0xb3, 21, 64])), { type: 'cc', channel: 3, cc: 21, value: 64 })
  assert.deepEqual(parseMidiMessage(new Uint8Array([0xb0, 64, 127])), { type: 'sustain', on: true })
  const cut = { trackId: 'keys' as const, key: 'synth.cutoff' }
  const vol = { trackId: null, key: 'master' }
  let links = withLink([], { channel: 0, cc: 21, target: cut })
  links = withLink(links, { channel: 0, cc: 22, target: vol })
  links = withLink(links, { channel: 0, cc: 21, target: vol }) // CC 21 now the master; the old master link and old CC 21 link go
  assert.deepEqual(links, [{ channel: 0, cc: 21, target: vol }])
  assert.deepEqual(parseLinks([{ channel: 0, cc: 21, target: cut }, { channel: 99, cc: 1, target: cut }, { channel: 0, cc: 1, target: { trackId: 'x', key: 'a' } }, null]), [{ channel: 0, cc: 21, target: cut }])
})

test('a hardware knob sets a setting like the knob would, clamped', () => {
  const p = createEmptyProject()
  const id = p.tracks[0].id
  const q = setSetting(p, id, 'synth.cutoff', 99999)
  assert.equal(q.tracks[0].kind === 'synth' && q.tracks[0].synth.cutoff, SYNTH_PARAMS.cutoff.max)
  assert.equal(setSetting(p, null, 'master', 0.5).master, 0.5)
  assert.equal(setSetting(p, null, 'fx.delayFeedback', 0.2).fx.delayFeedback, 0.2)
  assert.equal(setSetting(p, id, 'synth.amount', 5), p, 'FM settings do nothing on the SUB engine')
  assert.equal(setSetting(p, 'nope', 'volume', 0.5), p)
})
