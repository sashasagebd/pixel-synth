/**
 * Validates project data from outside the app (autosave now, imported files
 * in Milestone 7). Anything malformed is dropped or replaced with defaults,
 * so bad data can never crash the app.
 */

import {
  createEmptyProject,
  DRUM_VOICES,
  type DrumRow,
  type DrumSource,
  type DrumTrack,
  type InputTrack,
  MAX_BARS,
  MAX_DRUM_ROWS,
  MIN_TRIM,
  newRowId,
  newTrackId,
  type SynthTrack,
  TRACK_COLORS,
  MAX_BPM,
  MAX_TRACKS,
  MIN_BPM,
  type NoteEvent,
  type Project,
  PROJECT_VERSION,
  type StepResolution,
  TICKS_PER_STEP,
  type Track,
  DEFAULT_VOLUME,
  MAX_PATTERNS,
  type Pattern,
  MAX_PATTERN_NAME,
} from './project.ts'
import { parseSong } from './song.ts'
import { EQ_PARAMS, FX_PARAMS, type OtherSounds, sanitize, sanitizeSynth, SEND_PARAMS } from './sound.ts'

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
    ...(n.slide === true ? { slide: true as const } : {}),
  }
}

/** The current pattern's index and the other stored patterns (older projects have neither: one pattern, A). */
function parsePatterns(rawIndex: unknown, raw: unknown): { pattern: number; patterns: (Pattern | null)[] } {
  const pattern = isNum(rawIndex) ? clamp(Math.round(rawIndex), 0, MAX_PATTERNS - 1) : 0
  const list = Array.isArray(raw) ? raw.slice(0, MAX_PATTERNS) : []
  const patterns = list.map((p, i): Pattern | null => {
    const x = p as Partial<Pattern> | null
    if (i === pattern || !x || typeof x !== 'object') return null // the current one lives in notes/lengthBars
    return {
      notes: Array.isArray(x.notes) ? x.notes.map(parseNote).filter((n): n is NoteEvent => n !== null) : [],
      lengthBars: isNum(x.lengthBars) ? clamp(Math.round(x.lengthBars), 1, MAX_BARS) : 1,
    }
  })
  while (patterns.length > 0 && patterns[patterns.length - 1] === null) patterns.pop()
  return { pattern, patterns }
}

/** Names by letter: strings, trimmed, at most MAX_PATTERN_NAME long; no trailing empty ones. */
function parsePatternNames(raw: unknown): string[] {
  const names = (Array.isArray(raw) ? raw.slice(0, MAX_PATTERNS) : []).map((n) => (typeof n === 'string' ? n.trim().slice(0, MAX_PATTERN_NAME).trim() : ''))
  while (names.length > 0 && names[names.length - 1] === '') names.pop()
  return names
}

function parseSource(raw: unknown): DrumSource | null {
  const src = raw as { kind?: unknown; voice?: unknown; sampleId?: unknown } | null
  if (src?.kind === 'sample' && typeof src.sampleId === 'string') return { kind: 'sample', sampleId: src.sampleId }
  const voice = DRUM_VOICES.find((v) => src?.kind === 'builtin' && src.voice === v)
  return voice ? { kind: 'builtin', voice } : null
}

function parseTrim(r: Partial<DrumRow>) {
  const tune = isNum(r.tune) ? clamp(Math.round(r.tune), -12, 12) : 0
  let start = isNum(r.start) ? clamp(r.start, 0, 1) : 0
  let end = isNum(r.end) ? clamp(r.end, 0, 1) : 1
  if (end - start < MIN_TRIM) [start, end] = [0, 1] // nonsense trim: reset
  return { tune, start, end, reverse: r.reverse === true, gate: r.gate === true }
}

function parseRows(raw: unknown): DrumRow[] {
  if (!Array.isArray(raw)) return []
  const rows: DrumRow[] = []
  const notes = new Set<number>()
  for (const r of raw.slice(0, MAX_DRUM_ROWS) as Partial<DrumRow>[]) {
    const source = parseSource(r?.source)
    if (!r || !source || !isNum(r.note)) continue
    const note = clamp(Math.round(r.note), 0, 127)
    if (notes.has(note)) continue // notes must be unique within a kit
    notes.add(note)
    rows.push({
      id: str(r.id, newRowId()),
      name: str(r.name, 'Drum', 24),
      note,
      source,
      volume: isNum(r.volume) ? clamp(r.volume, 0, 1) : 0.8,
      muted: r.muted === true,
      ...parseTrim(r),
    })
  }
  return rows
}

function parseTrack(raw: unknown, index: number): Track | null {
  const t = raw as (Omit<Partial<SynthTrack>, 'kind'> & Partial<Pick<DrumTrack, 'rows'>> & { kind?: unknown }) | null
  if (!t || (t.kind !== 'synth' && t.kind !== 'drum' && t.kind !== 'input')) return null
  const base = {
    id: str(t.id, newTrackId()),
    name: str(t.name, `Track ${index + 1}`, 32),
    color: isNum(t.color) ? clamp(Math.round(t.color), 0, TRACK_COLORS - 1) : index % TRACK_COLORS,
    muted: t.muted === true,
    solo: t.solo === true,
    volume: isNum(t.volume) ? clamp(t.volume, 0, 1) : DEFAULT_VOLUME,
    pan: isNum(t.pan) ? clamp(t.pan, -1, 1) : 0,
    resolution: (t.resolution && t.resolution in TICKS_PER_STEP ? t.resolution : '16n') as StepResolution,
    lengthBars: isNum(t.lengthBars) ? clamp(Math.round(t.lengthBars), 1, MAX_BARS) : 1,
    notes: Array.isArray(t.notes) ? t.notes.map(parseNote).filter((n): n is NoteEvent => n !== null) : [],
    ...parsePatterns(t.pattern, t.patterns),
    patternNames: parsePatternNames(t.patternNames),
    sends: sanitize(SEND_PARAMS, t.sends),
    eq: sanitize(EQ_PARAMS, t.eq),
  }
  if (t.kind === 'synth') {
    const synth = sanitizeSynth(t.synth)
    // Each other engine's last sound (Milestone 23); files from before kept just one, as `otherSound`.
    const stored = (t as { otherSound?: unknown }).otherSound
    const raw = [...Object.values((t.otherSounds ?? {}) as Record<string, unknown>), ...(stored ? [stored] : [])]
    const others: OtherSounds = {}
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue
      const s = sanitizeSynth(r)
      if (s.engine !== synth.engine && !others[s.engine]) others[s.engine] = s
    }
    // Only keep a stored sound of the other engine.
    const recFree = (t as Partial<SynthTrack>).recFree === true
    return { ...base, kind: 'synth', synth, recFree, ...(Object.keys(others).length ? { otherSounds: others } : {}) }
  }
  if (t.kind === 'input') {
    const i = t as Partial<InputTrack>
    return {
      ...base,
      notes: [],
      pattern: 0,
      patterns: [],
      kind: 'input',
      monitor: i.monitor === true,
      stereo: i.stereo === true,
      gain: isNum(i.gain) ? clamp(i.gain, 0, 2) : 1,
      drive: isNum(i.drive) ? clamp(i.drive, 0, 1) : 0,
    }
  }
  return { ...base, kind: 'drum', rows: parseRows(t.rows) }
}

export function parseProject(raw: unknown): Project {
  const p = raw as Partial<Project> | null
  if (!p || typeof p !== 'object' || p.version !== PROJECT_VERSION || !Array.isArray(p.tracks)) return createEmptyProject()
  const tracks = p.tracks
    .slice(0, MAX_TRACKS)
    .map(parseTrack)
    .filter((t): t is Track => t !== null)
  // Ids must be unique, and there's at most one input track; later duplicates are dropped.
  const seen = new Set<string>()
  let hasInput = false
  const unique = tracks.filter((t) => {
    if (seen.has(t.id) || (t.kind === 'input' && hasInput)) return false
    seen.add(t.id)
    if (t.kind === 'input') hasInput = true
    return true
  })
  if (unique.length === 0) return createEmptyProject()
  return {
    version: PROJECT_VERSION,
    name: str(p.name, 'Untitled'),
    bpm: isNum(p.bpm) ? clamp(Math.round(p.bpm), MIN_BPM, MAX_BPM) : 120,
    swing: isNum(p.swing) ? clamp(p.swing, 0, 1) : 0,
    tracks: unique,
    keysTrackId: unique.some((t) => t.id === p.keysTrackId && t.kind !== 'input')
      ? p.keysTrackId!
      : (unique.find((t) => t.kind !== 'input') ?? unique[0]).id,
    fx: sanitize(FX_PARAMS, p.fx),
    master: isNum(p.master) ? clamp(p.master, 0, 1) : DEFAULT_VOLUME,
    song: parseSong(p.song, unique),
    limiter: p.limiter !== false, // older projects: on
  }
}
