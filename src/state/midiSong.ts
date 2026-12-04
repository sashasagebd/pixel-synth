/**
 * MIDI files and the project (Milestone 22). Export: what plays (the song in
 * SONG mode, the loop in LOOP mode, swing included), one part per track.
 * Import: each part of a file becomes a new track with one long pattern and a
 * Song clip at bar 1; channel 10 becomes a kit, its notes matched to General
 * MIDI drums. Pure, so it's tested on its own.
 */

import type { MidiPart, MidiSong } from '../io/midiFile.ts'
import { noteId } from './pattern.ts'
import {
  BAR_TICKS,
  createTrack,
  type DrumRow,
  type DrumVoice,
  drumRow,
  MAX_BARS,
  MAX_BPM,
  MAX_DRUM_ROWS,
  MIN_BPM,
  type NoteEvent,
  PPQ,
  type Project,
  type Track,
} from './project.ts'
import { newClipId, songEndTick } from './song.ts'
import { canAddTrack, nextColor } from './tracks.ts'
import { notesInRange, swingTick } from '../audio/scheduler.ts'
import { loopTicks } from '../audio/renderPlan.ts'

export const DRUM_CHANNEL = 9

// --- Export ---

/** The project as a MIDI song: what plays, at the project's tempo. Null if nothing would play. */
export function projectToMidi(p: Project): MidiSong | null {
  const end = p.song.mode === 'song' ? songEndTick(p.song) : loopTicks(p)
  const due = end > 0 ? notesInRange(p, 0, end) : []
  if (due.length === 0) return null
  let synthChannel = 0
  const channels = new Map<string, number>()
  for (const t of p.tracks) {
    if (t.kind === 'drum') channels.set(t.id, DRUM_CHANNEL)
    else if (t.kind === 'synth') {
      channels.set(t.id, synthChannel)
      synthChannel = (synthChannel + 1) % 16
      if (synthChannel === DRUM_CHANNEL) synthChannel++
    }
  }
  const parts: MidiPart[] = []
  for (const t of p.tracks) {
    const mine = due.filter((d) => d.track.id === t.id)
    if (mine.length === 0) continue
    parts.push({
      name: t.name,
      channel: channels.get(t.id) ?? 0,
      notes: mine.map((d) => {
        const tick = swingTick(d.tick, p.swing)
        const end = swingTick(d.tick + d.note.durationTicks, p.swing)
        return { tick, duration: Math.max(1, end - tick), pitch: d.note.pitch, velocity: d.note.velocity }
      }),
    })
  }
  return { ppq: PPQ, bpm: p.bpm, parts }
}

// --- Import ---

/** General MIDI drum notes to the nearest built-in sound, with a short name for the row. */
const GM_DRUMS: Record<number, [DrumVoice, string]> = {
  35: ['kick', 'Kick 2'],
  36: ['kick', 'Kick'],
  37: ['rim', 'Rim'],
  38: ['snare', 'Snare'],
  39: ['clap', 'Clap'],
  40: ['snare', 'Snare 2'],
  41: ['tom', 'Low tom'],
  42: ['hat-closed', 'Hat'],
  43: ['tom', 'Low tom 2'],
  44: ['hat-closed', 'Pedal hat'],
  45: ['tom', 'Tom'],
  46: ['hat-open', 'Open hat'],
  47: ['tom', 'Mid tom'],
  48: ['tom', 'High tom'],
  49: ['hat-open', 'Crash'],
  50: ['tom', 'High tom 2'],
  51: ['hat-open', 'Ride'],
  52: ['hat-open', 'China'],
  53: ['hat-open', 'Ride bell'],
  54: ['hat-closed', 'Tambourine'],
  55: ['hat-open', 'Splash'],
  56: ['cowbell', 'Cowbell'],
  57: ['hat-open', 'Crash 2'],
  59: ['hat-open', 'Ride 2'],
}

function drumFor(pitch: number): DrumRow {
  const [voice, name] = GM_DRUMS[pitch] ?? ['rim', `Note ${pitch}`]
  return drumRow(voice, pitch, name)
}

/**
 * A pitch never plays twice at once (as in the editors): a note that starts
 * before the same pitch has ended cuts the earlier one short.
 */
function untangle(notes: NoteEvent[]): NoteEvent[] {
  const sorted = [...notes].sort((a, b) => a.startTick - b.startTick)
  const last = new Map<number, NoteEvent>()
  const out: NoteEvent[] = []
  for (const n of sorted) {
    const prev = last.get(n.pitch)
    if (prev && prev.startTick + prev.durationTicks > n.startTick) {
      prev.durationTicks = n.startTick - prev.startTick
    }
    out.push(n)
    last.set(n.pitch, n)
  }
  return out.filter((n) => n.durationTicks > 0)
}

export type MidiImport = { project: Project; added: number; problems: string[]; tempo: { file: number; used: boolean } }

/**
 * Adds the song's parts as new tracks (up to the track limit). If the
 * project has no notes yet, it takes the file's tempo.
 */
export function importMidiSong(p: Project, song: MidiSong): MidiImport {
  const problems: string[] = []
  const scale = PPQ / song.ppq
  const maxTick = MAX_BARS * BAR_TICKS
  const empty = p.tracks.every((t) => t.notes.length === 0 && t.patterns.every((x) => !x || x.notes.length === 0))
  const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(song.bpm)))
  let project: Project = empty ? { ...p, bpm } : p
  let added = 0
  let cut = 0
  const parts = song.parts.filter((x) => x.notes.length > 0)
  for (const [i, part] of parts.entries()) {
    const drums = part.channel === DRUM_CHANNEL
    if (!canAddTrack(project, drums ? 'drum' : 'synth')) {
      problems.push(`${parts.length - i} part${parts.length - i > 1 ? 's' : ''} left out: a project has at most 16 tracks.`)
      break
    }
    let notes: NoteEvent[] = part.notes
      .map((n) => ({
        id: noteId(),
        pitch: n.pitch,
        startTick: Math.round(n.tick * scale),
        durationTicks: Math.max(1, Math.round(n.duration * scale)),
        velocity: Math.max(0.05, Math.min(1, n.velocity)),
      }))
      .filter((n) => {
        if (n.startTick < maxTick) return true
        cut++
        return false
      })
      .map((n) => ({ ...n, durationTicks: Math.min(n.durationTicks, maxTick - n.startTick) }))
    let track: Track = createTrack(drums ? 'drum' : 'synth', (part.name || `MIDI ${i + 1}`).slice(0, 32), nextColor(project))
    if (track.kind === 'drum') {
      // One row per drum used, the most used first, up to a kit's limit.
      const counts = new Map<number, number>()
      for (const n of notes) counts.set(n.pitch, (counts.get(n.pitch) ?? 0) + 1)
      const kept = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!).slice(0, MAX_DRUM_ROWS)
      if (kept.length < counts.size) problems.push(`${track.name}: ${counts.size - kept.length} drum sound(s) left out (a kit has at most ${MAX_DRUM_ROWS} rows).`)
      const rows = kept.sort((a, b) => a - b).map(drumFor)
      notes = notes.filter((n) => kept.includes(n.pitch))
      track = { ...track, rows }
    }
    notes = untangle(notes)
    const end = notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 1)
    const bars = Math.max(1, Math.min(MAX_BARS, Math.ceil(end / BAR_TICKS)))
    track = { ...track, notes, lengthBars: bars }
    project = {
      ...project,
      tracks: [...project.tracks, track],
      song: { ...project.song, clips: [...project.song.clips, { id: newClipId(), trackId: track.id, pattern: 0, startBar: 0, bars }] },
    }
    added++
  }
  if (cut > 0) problems.push(`${cut} note(s) after bar ${MAX_BARS} left out.`)
  return { project, added, problems, tempo: { file: bpm, used: empty && added > 0 } }
}

