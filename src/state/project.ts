/**
 * Project model shared by the UI and the audio engine.
 *
 * Timing is stored in ticks (PPQ), not step indices, so the step grid is only
 * a view over the data and a piano roll can be added later without migration.
 * PPQ = 96 divides cleanly into 8ths (48), 16ths (24), 8th triplets (32) and
 * 16th triplets (16).
 */
export const PPQ = 96
export const MAX_TRACKS = 16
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
  lengthTicks: number
  tracks: Track[]
}

export function createEmptyProject(): Project {
  return {
    version: PROJECT_VERSION,
    name: 'Untitled',
    bpm: 120,
    lengthTicks: PPQ * 4, // one bar of 4/4
    tracks: [],
  }
}
