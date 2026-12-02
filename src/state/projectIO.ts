/**
 * Validates project data from outside the app (autosave now, imported files
 * in Milestone 7). Anything malformed is dropped or replaced with defaults,
 * so bad data can never crash the app.
 */

import {
  createEmptyProject,
  MAX_BARS,
  MAX_BPM,
  MAX_TRACKS,
  MIN_BPM,
  type NoteEvent,
  type Project,
  PROJECT_VERSION,
  type StepResolution,
  TICKS_PER_STEP,
  type Track,
} from './project.ts'

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const str = (v: unknown, fallback: string, max = 64) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : fallback)

function parseNote(raw: unknown): NoteEvent | null {
  const n = raw as Partial<NoteEvent> | null
  if (!n || !isNum(n.startTick) || !isNum(n.durationTicks) || !isNum(n.pitch) || !isNum(n.velocity)) return null
  if (n.startTick < 0 || n.durationTicks <= 0) return null
  return {
    id: str(n.id, `n${Math.random().toString(36).slice(2, 10)}`),
    startTick: Math.round(n.startTick),
    durationTicks: Math.round(n.durationTicks),
    pitch: clamp(Math.round(n.pitch), 0, 127),
    velocity: clamp(n.velocity, 0, 1),
  }
}

function parseTrack(raw: unknown, index: number): Track | null {
  const t = raw as Partial<Track> | null
  if (!t || (t.kind !== 'synth' && t.kind !== 'drum')) return null
  const base = {
    id: str(t.id, `track-${index + 1}`),
    name: str(t.name, `Track ${index + 1}`, 32),
    muted: t.muted === true,
    volume: isNum(t.volume) ? clamp(t.volume, 0, 1) : 0.8,
    resolution: (t.resolution && t.resolution in TICKS_PER_STEP ? t.resolution : '16n') as StepResolution,
    lengthBars: isNum(t.lengthBars) ? clamp(Math.round(t.lengthBars), 1, MAX_BARS) : 1,
    notes: Array.isArray(t.notes) ? t.notes.map(parseNote).filter((n): n is NoteEvent => n !== null) : [],
  }
  if (t.kind === 'synth') return { ...base, kind: 'synth' }
  const source = (t as { source?: { kind?: string; sampleId?: unknown; voice?: unknown } }).source
  if (source?.kind === 'sample' && typeof source.sampleId === 'string') {
    return { ...base, kind: 'drum', source: { kind: 'sample', sampleId: source.sampleId } }
  }
  const VOICES = ['kick', 'snare', 'hat', 'clap'] as const
  const voice = VOICES.find((v) => source?.kind === 'builtin' && source.voice === v) ?? 'kick'
  return { ...base, kind: 'drum', source: { kind: 'builtin', voice } }
}

export function parseProject(raw: unknown): Project {
  const p = raw as Partial<Project> | null
  if (!p || typeof p !== 'object' || p.version !== PROJECT_VERSION || !Array.isArray(p.tracks)) return createEmptyProject()
  const tracks = p.tracks
    .slice(0, MAX_TRACKS)
    .map(parseTrack)
    .filter((t): t is Track => t !== null)
  // Ids must be unique; later duplicates are dropped.
  const seen = new Set<string>()
  const unique = tracks.filter((t) => !seen.has(t.id) && seen.add(t.id))
  if (unique.length === 0) return createEmptyProject()
  return {
    version: PROJECT_VERSION,
    name: str(p.name, 'Untitled'),
    bpm: isNum(p.bpm) ? clamp(Math.round(p.bpm), MIN_BPM, MAX_BPM) : 120,
    swing: isNum(p.swing) ? clamp(p.swing, 0, 1) : 0,
    tracks: unique,
  }
}
