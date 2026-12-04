/**
 * Project model shared by the UI and the audio engine.
 *
 * Timing is stored in ticks (PPQ), not step indices, so the step grid is only
 * a view over the data and a piano roll can be added later without migration.
 * PPQ = 96 divides cleanly into 8ths (48), 16ths (24), 8th triplets (32) and
 * 16th triplets (16).
 */
import type { AutoLane } from './automation.ts'
import { defaultEq, defaultFx, defaultSends, defaultSynth, type Eq, type FxSettings, type OtherSounds, type Sends, type SynthParams } from './sound.ts'

export const PPQ = 96
export const BEATS_PER_BAR = 4 // 4/4 only for now
export const BAR_TICKS = PPQ * BEATS_PER_BAR
export const MAX_TRACKS = 16
/** The longest a pattern can be (Milestone 21: patterns grow with their notes, like the song, up to 999 bars). */
export const MAX_BARS = 999
export const MAX_PATTERNS = 16 // A..P
export const MAX_PATTERN_NAME = 12
export const TRACK_COLORS = 8 // palette-matched colors, see theme/themes.ts
export const MAX_DRUM_ROWS = 16
export const PROJECT_VERSION = 1

export type StepResolution = '8n' | '16n' | '8t' | '16t'

export const TICKS_PER_STEP: Record<StepResolution, number> = {
  '8n': PPQ / 2,
  '16n': PPQ / 4,
  '8t': PPQ / 3,
  '16t': PPQ / 6,
}

/** A stored pattern (Milestone 13): its own notes and length. */
export type Pattern = { notes: NoteEvent[]; lengthBars: number }

export const patternLetter = (i: number) => String.fromCharCode(65 + i)

export type NoteEvent = {
  id: string
  startTick: number
  durationTicks: number
  pitch: number // MIDI note number
  velocity: number // 0..1
  /** Mono synth tracks: glide from this note into the next one (TB-303 style). Absent = false. */
  slide?: true
}

type TrackBase = {
  id: string
  name: string
  color: number // 0..TRACK_COLORS-1, index into the palette's track colors
  muted: boolean
  solo: boolean
  volume: number // 0..1
  pan: number // -1 (left) .. 1 (right); 0 = centre
  resolution: StepResolution
  /** The current pattern (the one the sequencer shows and LOOP plays): its length and notes. */
  lengthBars: number // 1..MAX_BARS; the track loops at this length
  notes: NoteEvent[]
  /** Which pattern is current: 0..MAX_PATTERNS-1, shown as A..P (Milestone 13). */
  pattern: number
  /** The other patterns, by letter. The current one's slot is null (its contents are `notes` and `lengthBars`). */
  patterns: (Pattern | null)[]
  /** Optional pattern names by letter ("" = none; Milestone 18), shown on song clips. */
  patternNames: string[]
  /** How much of this track goes to the shared delay and reverb. */
  sends: Sends
  /** EQ before the fader (Milestone 16). */
  eq: Eq
}

/**
 * `synth`: the sound playing now. `otherSounds`: the other engines' last sounds
 * (Milestone 12), so switching SUB / FM back and forth restores each whole sound.
 */
export type SynthTrack = TrackBase & {
  kind: 'synth'
  synth: SynthParams
  otherSounds?: OtherSounds
  /** REC keeps the timing as played instead of snapping to steps (Milestone 17). */
  recFree: boolean
}

export const DRUM_VOICES = ['kick', 'snare', 'clap', 'hat-closed', 'hat-open', 'tom', 'rim', 'cowbell'] as const
export type DrumVoice = (typeof DRUM_VOICES)[number]

export type DrumSource =
  | { kind: 'builtin'; voice: DrumVoice }
  | { kind: 'sample'; sampleId: string } // key into IndexedDB sample store (Milestone 5)

/**
 * One row of a drum kit. Notes on a drum track use the row's `note` as their
 * pitch, so rows can be reordered freely and a MIDI keyboard can play them.
 */
export type DrumRow = {
  id: string
  name: string
  note: number // MIDI note number, unique within the kit
  source: DrumSource
  volume: number // 0..1
  muted: boolean
  /** Sample options (ignored for built-in voices). */
  tune: number // semitones, -12..12
  start: number // trim start, 0..1 of the sample's length
  end: number // trim end, 0..1, > start
  reverse: boolean
  /** Gate: the sample stops when its note ends (ties extend it) instead of playing to the end. */
  gate: boolean
}

export const SAMPLE_ROW_DEFAULTS = { tune: 0, start: 0, end: 1, reverse: false, gate: false } as const
export const MIN_TRIM = 0.01 // the kept part is at least 1% of the sample

export type SamplePlayback = { offset: number; duration: number; rate: number; reversed: boolean }

/**
 * Which part of a sample a row plays, in seconds of the (possibly reversed)
 * buffer. Reversed rows play the same trimmed region backwards, so the trim
 * points keep meaning the same part of the sound.
 */
export function samplePlayback(row: Pick<DrumRow, 'tune' | 'start' | 'end' | 'reverse'>, length: number): SamplePlayback {
  const start = Math.min(row.start, row.end)
  const end = Math.max(row.start, row.end)
  return {
    offset: (row.reverse ? 1 - end : start) * length,
    duration: (end - start) * length,
    rate: 2 ** (row.tune / 12),
    reversed: row.reverse,
  }
}

export type DrumTrack = TrackBase & { kind: 'drum'; rows: DrumRow[] }

/**
 * Live audio input (guitar, mic). No notes or sequencer; at most one per
 * project. The device itself is chosen per browser, not stored here.
 */
export type InputTrack = TrackBase & {
  kind: 'input'
  monitor: boolean // heard through the app? Off by default.
  stereo: boolean // false: mixed to mono, centred
  gain: number // input level, 0..2
  drive: number // 0..1
}

export type Track = SynthTrack | DrumTrack | InputTrack

export type Project = {
  version: typeof PROJECT_VERSION
  name: string
  bpm: number
  swing: number // 0..1: how far every second 16th is delayed, up to half a 16th
  tracks: Track[]
  /** The track the on-screen and MIDI keyboards play. */
  keysTrackId: string
  /** Settings of the shared delay and reverb. */
  fx: FxSettings
  /** Master level, 0..1 (the Mixer's MASTER fader). */
  master: number
  /** The arrangement (Milestone 13b): pattern clips, the start marker, and LOOP or SONG playback. */
  song: Song
  /** The master limiter (Milestone 16): on unless switched off. */
  limiter: boolean
}

/**
 * A pattern placed on a track's lane: from `startBar`, `bars` long. The
 * pattern repeats to fill it (or is cut short if the clip is shorter).
 */
export type Clip = { id: string; trackId: string; pattern: number; startBar: number; bars: number }
/** `lanes`: automation (Milestone 20), played in SONG mode. */
export type Song = { clips: Clip[]; startBar: number; mode: 'loop' | 'song'; lanes: AutoLane[] }
export const MAX_SONG_BARS = 999
export const emptySong = (): Song => ({ clips: [], startBar: 0, mode: 'loop', lanes: [] })

export const DEFAULT_VOLUME = 0.8 // tracks and master

export const MIN_BPM = 40
export const MAX_BPM = 240

export function trackLengthTicks(track: Track): number {
  return track.lengthBars * BAR_TICKS
}

/** General MIDI drum-map note and display name for each built-in voice. */
export const DRUM_VOICE_INFO: Record<DrumVoice, { note: number; name: string }> = {
  kick: { note: 36, name: 'Kick' },
  rim: { note: 37, name: 'Rim' },
  snare: { note: 38, name: 'Snare' },
  clap: { note: 39, name: 'Clap' },
  'hat-closed': { note: 42, name: 'Hat' },
  tom: { note: 45, name: 'Tom' },
  'hat-open': { note: 46, name: 'Open hat' },
  cowbell: { note: 56, name: 'Cowbell' },
}

const DEFAULT_KIT: DrumVoice[] = ['kick', 'snare', 'hat-closed', 'clap']

export const newTrackId = () => `t${Math.random().toString(36).slice(2, 10)}`
export const newRowId = () => `r${Math.random().toString(36).slice(2, 10)}`

export function drumRow(voice: DrumVoice, note = DRUM_VOICE_INFO[voice].note, name = DRUM_VOICE_INFO[voice].name): DrumRow {
  return { id: newRowId(), name, note, source: { kind: 'builtin', voice }, volume: 0.8, muted: false, ...SAMPLE_ROW_DEFAULTS }
}

export function createTrack(kind: Track['kind'], name: string, color: number, id = newTrackId()): Track {
  const base = { id, name, color, muted: false, solo: false, volume: DEFAULT_VOLUME, pan: 0, resolution: '16n' as const, lengthBars: 1, notes: [], pattern: 0, patterns: [], patternNames: [], sends: defaultSends(), eq: defaultEq() }
  if (kind === 'synth') return { ...base, kind, synth: defaultSynth(), recFree: false }
  if (kind === 'input') return { ...base, kind, monitor: false, stereo: false, gain: 1, drive: 0 }
  return { ...base, kind, rows: DEFAULT_KIT.map((v) => drumRow(v)) }
}

export function createEmptyProject(): Project {
  const synth = createTrack('synth', 'Synth 1', 0, 'track-1')
  return { version: PROJECT_VERSION, name: 'Untitled', bpm: 120, swing: 0, tracks: [synth], keysTrackId: synth.id, fx: defaultFx(), master: DEFAULT_VOLUME, song: emptySong(), limiter: true }
}
