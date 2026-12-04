/**
 * Pure track and drum-kit operations on a project. Each returns a new project
 * (or the same one if the action isn't allowed).
 */

import {
  createTrack,
  DRUM_VOICE_INFO,
  DRUM_VOICES,
  type DrumRow,
  type DrumSource,
  type DrumTrack,
  drumRow,
  MAX_BARS,
  MAX_DRUM_ROWS,
  MAX_TRACKS,
  MIN_TRIM,
  type Project,
  TICKS_PER_STEP,
  TRACK_COLORS,
  type Track,
  type NoteEvent,
} from './project.ts'
import { removeTrackClips } from './song.ts'
import { addNote, VELOCITY } from './pattern.ts'

const mapTrack = (p: Project, id: string, fn: (t: Track) => Track): Project => ({
  ...p,
  tracks: p.tracks.map((t) => (t.id === id ? fn(t) : t)),
})

const mapKit = (p: Project, id: string, fn: (t: DrumTrack) => DrumTrack): Project =>
  mapTrack(p, id, (t) => (t.kind === 'drum' ? fn(t) : t))

/** First color not in use, or the least used one once all 8 are taken. */
export function nextColor(p: Project): number {
  const uses = Array.from({ length: TRACK_COLORS }, (_, c) => p.tracks.filter((t) => t.color === c).length)
  return uses.indexOf(Math.min(...uses))
}

/** "Synth 2", "Drums 3": the first number not already taken for that kind. */
function nextName(p: Project, kind: Track['kind']): string {
  const prefix = kind === 'synth' ? 'Synth' : kind === 'drum' ? 'Drums' : 'Input'
  for (let n = 1; ; n++) if (!p.tracks.some((t) => t.name === `${prefix} ${n}`)) return `${prefix} ${n}`
}

export function canAddTrack(p: Project, kind?: Track['kind']): boolean {
  if (kind === 'input' && p.tracks.some((t) => t.kind === 'input')) return false // one input at a time
  return p.tracks.length < MAX_TRACKS
}

/** Tracks that hold notes (and so have a sequencer and can be played from the keyboard). */
export const isNoteTrack = (t: Track) => t.kind !== 'input'

/** Adds a track at the end. Returns the project and the new track's id. */
export function addTrack(p: Project, kind: Track['kind']): { project: Project; id: string | null } {
  if (!canAddTrack(p, kind)) return { project: p, id: null }
  const track = createTrack(kind, nextName(p, kind), nextColor(p))
  return { project: { ...p, tracks: [...p.tracks, track] }, id: track.id }
}

/** "REC 1", "REC 2"...: the first number not used by a track or a library sample. */
export function nextTakeName(p: Project, sampleNames: readonly string[]): string {
  const used = new Set([...p.tracks.map((t) => t.name), ...sampleNames])
  for (let n = 1; ; n++) if (!used.has(`REC ${n}`)) return `REC ${n}`
}

/**
 * PUT ON KIT for a recorded take: a new drum track with one row playing the
 * sample, a full-level hit on step 1, and the take's length, so it loops
 * exactly. Existing tracks don't change. Null id if the track limit is reached.
 */
export function addTakeTrack(p: Project, sampleId: string, name: string, bars: number): { project: Project; id: string | null } {
  if (!canAddTrack(p, 'drum')) return { project: p, id: null }
  const base = createTrack('drum', name, nextColor(p))
  if (base.kind !== 'drum') return { project: p, id: null }
  const row: DrumRow = { ...drumRow('kick', DRUM_VOICE_INFO.kick.note, name), source: { kind: 'sample', sampleId } }
  const kit: DrumTrack = { ...base, lengthBars: Math.max(1, Math.min(MAX_BARS, Math.round(bars))), rows: [row] }
  const track = addNote(kit, row.note, 0, TICKS_PER_STEP[kit.resolution], VELOCITY.accent)
  return { project: { ...p, tracks: [...p.tracks, track] }, id: track.id }
}

/** Removes a track. The last track can't be removed. The keyboard moves to a neighbour if needed. */
export function removeTrack(p: Project, id: string): Project {
  const index = p.tracks.findIndex((t) => t.id === id)
  if (index < 0 || p.tracks.length <= 1) return p
  const tracks = p.tracks.filter((t) => t.id !== id)
  if (!tracks.some(isNoteTrack)) return p // keep at least one track that can hold notes
  let keysTrackId = p.keysTrackId
  if (keysTrackId === id) {
    // Move the keyboard to the nearest note track.
    const after = tracks.slice(index).find(isNoteTrack)
    keysTrackId = (after ?? [...tracks].reverse().find(isNoteTrack))!.id
  }
  return { ...p, tracks, keysTrackId, song: removeTrackClips(p.song, id) }
}

export function moveTrack(p: Project, id: string, toIndex: number): Project {
  const from = p.tracks.findIndex((t) => t.id === id)
  if (from < 0) return p
  const tracks = p.tracks.filter((t) => t.id !== id)
  tracks.splice(Math.max(0, Math.min(toIndex, tracks.length)), 0, p.tracks[from])
  return { ...p, tracks }
}

export const renameTrack = (p: Project, id: string, name: string) =>
  name.trim() ? mapTrack(p, id, (t) => ({ ...t, name: name.trim().slice(0, 32) })) : p
export const setTrackColor = (p: Project, id: string, color: number) =>
  mapTrack(p, id, (t) => ({ ...t, color: Math.max(0, Math.min(TRACK_COLORS - 1, color)) }))
export const setTrackVolume = (p: Project, id: string, volume: number) =>
  mapTrack(p, id, (t) => ({ ...t, volume: Math.max(0, Math.min(1, volume)) }))
export const toggleMute = (p: Project, id: string) => mapTrack(p, id, (t) => ({ ...t, muted: !t.muted }))
export const toggleSolo = (p: Project, id: string) => mapTrack(p, id, (t) => ({ ...t, solo: !t.solo }))
/** Inputs have no notes, so they can't be played from the keyboard. */
export const setKeysTrack = (p: Project, id: string) =>
  p.tracks.some((t) => t.id === id && isNoteTrack(t)) && p.keysTrackId !== id ? { ...p, keysTrackId: id } : p

/** Why a track can't be heard, or null if it can. For telling the user, not for audio. */
export function silencedBy(p: Project, track: Track): string | null {
  if (track.muted) return 'this track is muted (M)'
  const soloed = p.tracks.filter((t) => t.solo)
  if (soloed.length && !track.solo) {
    return soloed.length === 1 ? `${soloed[0].name} is soloed (S)` : `${soloed.length} other tracks are soloed (S)`
  }
  if (track.volume === 0) return 'its volume is at zero'
  return null
}

/** Whether a track is heard, given mute and solo across the project. */
export function isAudible(p: Project, track: Track): boolean {
  if (track.muted) return false
  return !p.tracks.some((t) => t.solo) || track.solo
}

// --- Drum kits ---

export function canAddRow(kit: DrumTrack): boolean {
  return kit.rows.length < MAX_DRUM_ROWS
}

/** Adds a row, picking a built-in voice the kit doesn't use yet and a free note number. */
export function addRow(p: Project, trackId: string): Project {
  return mapKit(p, trackId, (kit) => {
    if (!canAddRow(kit)) return kit
    const used = new Set(kit.rows.map((r) => (r.source.kind === 'builtin' ? r.source.voice : null)))
    const voice = DRUM_VOICES.find((v) => !used.has(v)) ?? 'kick'
    const notes = new Set(kit.rows.map((r) => r.note))
    let note = DRUM_VOICE_INFO[voice].note
    while (notes.has(note)) note++
    return { ...kit, rows: [...kit.rows, drumRow(voice, note)] }
  })
}

/** Removes a row and its notes. A kit keeps at least one row. */
export function removeRow(p: Project, trackId: string, rowId: string): Project {
  return mapKit(p, trackId, (kit) => {
    const row = kit.rows.find((r) => r.id === rowId)
    if (!row || kit.rows.length <= 1) return kit
    // The row's notes go from every pattern, not just the current one.
    const drop = (notes: NoteEvent[]) => notes.filter((n) => n.pitch !== row.note)
    return {
      ...kit,
      rows: kit.rows.filter((r) => r !== row),
      notes: drop(kit.notes),
      patterns: kit.patterns.map((p) => (p ? { ...p, notes: drop(p.notes) } : p)),
    }
  })
}

export function moveRow(p: Project, trackId: string, rowId: string, toIndex: number): Project {
  return mapKit(p, trackId, (kit) => {
    const row = kit.rows.find((r) => r.id === rowId)
    if (!row) return kit
    const rows = kit.rows.filter((r) => r !== row)
    rows.splice(Math.max(0, Math.min(toIndex, rows.length)), 0, row)
    return { ...kit, rows }
  })
}

function mapRow(p: Project, trackId: string, rowId: string, fn: (r: DrumRow) => DrumRow): Project {
  return mapKit(p, trackId, (kit) => ({ ...kit, rows: kit.rows.map((r) => (r.id === rowId ? fn(r) : r)) }))
}

export const renameRow = (p: Project, trackId: string, rowId: string, name: string) =>
  name.trim() ? mapRow(p, trackId, rowId, (r) => ({ ...r, name: name.trim().slice(0, 24) })) : p
export const setRowSource = (p: Project, trackId: string, rowId: string, source: DrumSource) =>
  mapRow(p, trackId, rowId, (r) => ({ ...r, source }))
export const setRowVolume = (p: Project, trackId: string, rowId: string, volume: number) =>
  mapRow(p, trackId, rowId, (r) => ({ ...r, volume: Math.max(0, Math.min(1, volume)) }))
export const toggleRowMute = (p: Project, trackId: string, rowId: string) =>
  mapRow(p, trackId, rowId, (r) => ({ ...r, muted: !r.muted }))

/** Sets sample options; trim is kept ordered with a minimum length. */
export function setRowSampleOptions(
  p: Project,
  trackId: string,
  rowId: string,
  opts: Partial<Pick<DrumRow, 'tune' | 'start' | 'end' | 'reverse' | 'gate'>>,
): Project {
  return mapRow(p, trackId, rowId, (r) => {
    const next = { ...r, ...opts }
    next.tune = Math.max(-12, Math.min(12, Math.round(next.tune)))
    next.start = Math.max(0, Math.min(1 - MIN_TRIM, next.start))
    next.end = Math.max(next.start + MIN_TRIM, Math.min(1, next.end))
    return next
  })
}

/**
 * The samples a track uses: its kit rows', or its sampler's (Milestone 23).
 * `stored`: also samplers in sounds it isn't playing now (other engines'),
 * so switching back finds them, e.g. in an exported zip.
 */
export function trackSampleIds(t: Track, stored = true): string[] {
  if (t.kind === 'drum') return t.rows.flatMap((r) => (r.source.kind === 'sample' ? [r.source.sampleId] : []))
  if (t.kind !== 'synth') return []
  const sounds = [t.synth, ...(stored ? Object.values(t.otherSounds ?? {}) : [])]
  return sounds.flatMap((s) => (s && s.engine === 'smp' && s.sampleId ? [s.sampleId] : []))
}

/** How many kit rows and samplers use a sample, across the project. */
export function sampleUses(p: Project, sampleId: string): number {
  return p.tracks.reduce((n, t) => n + trackSampleIds(t).filter((id) => id === sampleId).length, 0)
}

/** Sample ids the project uses (kits and samplers, including sounds not playing now). */
export function usedSampleIds(p: Project): Set<string> {
  return new Set(p.tracks.flatMap((t) => trackSampleIds(t)))
}
