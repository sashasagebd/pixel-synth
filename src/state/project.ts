/**
 * Project model shared by the UI and the audio engine.
 *
 * Timing is stored in ticks (PPQ), not step indices, so the step grid is only
 * a view over the data and a piano roll can be added later without migration.
 * PPQ = 96 divides cleanly into 8ths (48), 16ths (24), 8th triplets (32) and
 * 16th triplets (16).
 */
export const PPQ = 96
export const BEATS_PER_BAR = 4 // 4/4 only for now
export const BAR_TICKS = PPQ * BEATS_PER_BAR
export const MAX_TRACKS = 16
export const MAX_BARS = 4
export const PROJECT_VERSION = 1

export type StepResolution = '8n' | '16n' | '8t' | '16t'

export const TICKS_PER_STEP: Record<StepResolution, number> = {
  '8n': PPQ / 2,
  '16n': PPQ / 4,
  '8t': PPQ / 3,
  '16t': PPQ / 6,
}

export type NoteEvent = {
  id: string
  startTick: number
  durationTicks: number
  pitch: number // MIDI note number
  velocity: number // 0..1
}

type TrackBase = {
  id: string
  name: string
  muted: boolean
  volume: number // 0..1
  resolution: StepResolution
  lengthBars: number // 1..MAX_BARS; the track loops at this length
  notes: NoteEvent[]
}

export type SynthTrack = TrackBase & { kind: 'synth' }

export type DrumSource =
  | { kind: 'builtin'; voice: 'kick' | 'snare' | 'hat' | 'clap' }
  | { kind: 'sample'; sampleId: string } // key into IndexedDB sample store

export type DrumTrack = TrackBase & { kind: 'drum'; source: DrumSource }

export type Track = SynthTrack | DrumTrack

export type Project = {
  version: typeof PROJECT_VERSION
  name: string
  bpm: number
  swing: number // 0..1: how far every second 16th is delayed, up to half a 16th
  tracks: Track[]
}

export const MIN_BPM = 40
export const MAX_BPM = 240

export function trackLengthTicks(track: Track): number {
  return track.lengthBars * BAR_TICKS
}

export function createEmptyProject(): Project {
  return {
    version: PROJECT_VERSION,
    name: 'Untitled',
    bpm: 120,
    swing: 0,
    tracks: [
      {
        kind: 'synth',
        id: 'track-1',
        name: 'Synth 1',
        muted: false,
        volume: 0.8,
        resolution: '16n',
        lengthBars: 1,
        notes: [],
      },
    ],
  }
}
