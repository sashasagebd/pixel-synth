/**
 * Undo / redo (Milestone 14). Every project change goes through
 * `projectStore.set`, which hands the project before and after to `History`.
 *
 * Changes are named by comparing the two projects (`describeChange`), so no
 * call site has to remember to label its edit, and new fields are still
 * recorded (as EDIT). Navigation (which pattern a track shows, the keyboard
 * track, LOOP / SONG, the song start marker) isn't a step of its own; undoing
 * an edit restores the whole project as it was, so it comes back with it.
 *
 * Steps are whole-project snapshots. The project is immutable and shares
 * unchanged parts, so a step costs little more than what changed.
 */
import { patternAt } from './pattern.ts'
import { BAR_TICKS, MAX_PATTERNS, patternLetter, type DrumRow, type NoteEvent, type Project, type Track } from './project.ts'
import type { SynthParams } from './sound.ts'
import { paramOf } from './automation.ts'
import { EQ_NAMES, FX_NAMES, SEND_NAMES, SYNTH_NAMES } from './names.ts'

/**
 * Where a change happened, so undo and redo can show it: the track window
 * to bring to that track and, for notes, the bar and pitch to scroll to.
 */
export type Reveal = { trackId: string; window: 'sequencer' | 'sound'; bar?: number; pitch?: number }
export type Change = { label: string; key: string; reveal?: Reveal }

/** Deep equality for plain data; cheap when most of it is shared. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => k in b && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

const PROJECT_FIELDS: Record<string, string> = { name: 'RENAME PROJECT', bpm: 'TEMPO', swing: 'SWING', master: 'MASTER LEVEL', limiter: 'LIMIT' }
const TRACK_FIELDS: Record<string, string> = {
  name: 'RENAME TRACK',
  color: 'COLOR',
  volume: 'VOLUME',
  pan: 'PAN',
  muted: 'MUTE',
  solo: 'SOLO',
  resolution: 'STEP SIZE',
  // input tracks
  monitor: 'MONITOR',
  stereo: 'STEREO',
  gain: 'INPUT LEVEL',
  drive: 'DRIVE',
  // synth tracks
  recFree: 'REC SNAP',
  patternNames: 'NAME PATTERN',
}
/** Track fields edited in the Sound window (the rest live in the Tracks and Mixer windows). */
const SOUND_FIELDS = new Set(['monitor', 'stereo', 'gain', 'drive', 'sends'])
const ROW_FIELDS: Record<string, string> = {
  name: 'RENAME ROW',
  note: 'ROW NOTE',
  source: 'ROW SOUND',
  volume: 'ROW VOLUME',
  muted: 'ROW MUTE',
  tune: 'TUNE',
  start: 'TRIM',
  end: 'TRIM',
  reverse: 'REVERSE',
  gate: 'GATE',
}
/** Track fields handled by the pattern comparison (or never changing). */
const PATTERN_FIELDS = new Set(['id', 'kind', 'pattern', 'patterns', 'notes', 'lengthBars'])

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id)

/** Added, removed or reordered items, by id. */
function listChange(a: readonly { id: string }[], b: readonly { id: string }[], noun: string): string | null {
  const ia = ids(a)
  const ib = ids(b)
  if (ib.some((id) => !ia.includes(id))) return `ADD ${noun}`
  if (ia.some((id) => !ib.includes(id))) return `${noun === 'ROW' ? 'REMOVE' : 'DELETE'} ${noun}`
  if (ia.some((id, i) => ib[i] !== id)) return `MOVE ${noun}`
  return null
}

function rowChange(a: DrumRow[], b: DrumRow[]): string | null {
  const list = listChange(a, b, 'ROW')
  if (list) return list
  for (const rb of b) {
    const ra = a.find((r) => r.id === rb.id)!
    for (const k of Object.keys(rb) as (keyof DrumRow)[]) if (!same(ra[k], rb[k])) return ROW_FIELDS[k] ?? 'EDIT KIT'
  }
  return null
}

function soundChange(a: SynthParams, b: SynthParams): string | null {
  if (a.engine !== b.engine) return 'ENGINE'
  const changed = (Object.keys(b) as (keyof SynthParams)[]).filter((k) => a[k] !== b[k])
  if (changed.length === 0) return null
  return changed.length === 1 ? (SYNTH_NAMES[changed[0]] ?? 'SOUND') : 'PRESET'
}

/** A note added, removed or changed between two versions of a pattern. */
function changedNote(a: NoteEvent[], b: NoteEvent[]): NoteEvent | undefined {
  const before = new Map(a.map((n) => [n.id, n]))
  const changed = b.find((n) => !same(before.get(n.id), n))
  if (changed) return changed
  const after = new Set(b.map((n) => n.id))
  return a.find((n) => !after.has(n.id))
}

type TrackWhat = { what: string; window?: Reveal['window']; bar?: number; pitch?: number }

/** Pattern edits (notes, lengths, DUPLICATE), ignoring a plain switch of the current pattern. */
function patternChange(a: Track, b: Track): TrackWhat | null {
  const switched = a.pattern !== b.pattern
  for (let i = 0; i < MAX_PATTERNS; i++) {
    const pa = patternAt(a, i)
    const pb = patternAt(b, i)
    if (same(pa.notes, pb.notes) && pa.lengthBars === pb.lengthBars) continue
    // Switching to a letter never used gives it the length of the pattern you came from;
    // an empty pattern's length only matters once it's edited.
    if (switched && pa.notes.length === 0 && pb.notes.length === 0) continue
    const window = 'sequencer'
    if (switched && i === b.pattern && pa.notes.length === 0) return { what: 'DUPLICATE', window, bar: 0 }
    if (same(pa.notes, pb.notes)) return { what: `LENGTH ${patternLetter(i)}`, window }
    const note = changedNote(pa.notes, pb.notes)
    return { what: `NOTES ${patternLetter(i)}`, window, bar: note && Math.floor(note.startTick / BAR_TICKS), pitch: note?.pitch }
  }
  return null
}

/** What changed on one track, or null for nothing (or only a pattern switch). */
function trackChange(a: Track, b: Track): TrackWhat | null {
  if (a.kind === 'drum' && b.kind === 'drum') {
    const rows = rowChange(a.rows, b.rows)
    if (rows) return { what: rows, window: 'sequencer' }
  }
  const pattern = patternChange(a, b)
  if (pattern) return pattern
  if (a.kind === 'synth' && b.kind === 'synth') {
    const sound = soundChange(a.synth, b.synth)
    if (sound) return { what: sound, window: 'sound' }
  }
  const ra = a as unknown as Record<string, unknown>
  const rb = b as unknown as Record<string, unknown>
  for (const k of Object.keys(rb)) {
    // synth and rows were compared above; otherSounds changes only with the engine.
    if (PATTERN_FIELDS.has(k) || k === 'synth' || k === 'rows' || k === 'otherSounds' || same(ra[k], rb[k])) continue
    if (k === 'sends') {
      const s = Object.keys(b.sends).find((s) => a.sends[s as keyof typeof a.sends] !== b.sends[s as keyof typeof b.sends])
      return { what: SEND_NAMES[s ?? ''] ?? 'SENDS', window: 'sound' }
    }
    if (k === 'eq') {
      const e = Object.keys(b.eq).find((e) => a.eq[e as keyof typeof a.eq] !== b.eq[e as keyof typeof b.eq])
      return { what: EQ_NAMES[e ?? ''] ?? 'EQ', window: 'sound' }
    }
    if (k === 'resolution' || k === 'patternNames') return { what: TRACK_FIELDS[k], window: 'sequencer' }
    return { what: TRACK_FIELDS[k] ?? 'EDIT', window: SOUND_FIELDS.has(k) ? 'sound' : undefined }
  }
  return null
}

function clipChange(a: Project['song'], b: Project['song']): string | null {
  const list = listChange(a.clips, b.clips, 'CLIP')
  if (list) return list
  for (const cb of b.clips) {
    const ca = a.clips.find((c) => c.id === cb.id)!
    if (ca.startBar !== cb.startBar) return 'MOVE CLIP'
    if (ca.bars !== cb.bars) return 'RESIZE CLIP'
    if (!same(ca, cb)) return 'CLIP PATTERN'
  }
  return null
}

/** Automation lanes (Milestone 20): added, removed, or their points edited; named with the setting and track. */
function laneChange(a: Project, b: Project): Change | null {
  if (same(a.song.lanes, b.song.lanes)) return null
  const where = (trackId: string | null) => (trackId === null ? 'MASTER' : (b.tracks.find((t) => t.id === trackId) ?? a.tracks.find((t) => t.id === trackId))?.name.toUpperCase())
  const name = (l: { trackId: string | null; param: string }) => `${paramOf(b, l)?.name ?? 'LANE'} (${where(l.trackId)})`
  const added = b.song.lanes.find((l) => !a.song.lanes.some((x) => x.id === l.id))
  if (added) return { label: `ADD LANE ${name(added)}`, key: `lane:${added.id}:add` }
  const removed = a.song.lanes.find((l) => !b.song.lanes.some((x) => x.id === l.id))
  if (removed) return { label: `DELETE LANE ${name(removed)}`, key: `lane:${removed.id}:del` }
  const edited = b.song.lanes.find((l) => !same(l, a.song.lanes.find((x) => x.id === l.id)))
  return edited ? { label: `AUTOMATION ${name(edited)}`, key: `lane:${edited.id}` } : { label: 'AUTOMATION', key: 'lanes' }
}

/**
 * Names the change from `a` to `b`, or null when nothing changed but
 * navigation. `key` tells repeated changes to the same thing apart, so one
 * gesture (a knob drag) becomes one step.
 */
export function describeChange(a: Project, b: Project): Change | null {
  if (a === b) return null
  const tracks = listChange(a.tracks, b.tracks, 'TRACK')
  if (tracks) return { label: tracks, key: 'tracks' }
  for (const tb of b.tracks) {
    const ta = a.tracks.find((t) => t.id === tb.id)!
    if (ta === tb) continue
    const t = trackChange(ta, tb)
    if (!t) continue
    const reveal = t.window && { trackId: tb.id, window: t.window, bar: t.bar, pitch: t.pitch }
    return { label: `${t.what} (${tb.name.toUpperCase()})`, key: `${tb.id}:${t.what}`, ...(reveal ? { reveal } : {}) }
  }
  const clips = clipChange(a.song, b.song)
  if (clips) return { label: clips, key: `song:${clips}` }
  const lane = laneChange(a, b)
  if (lane) return lane
  for (const k of Object.keys(b) as (keyof Project)[]) {
    if (k === 'tracks' || k === 'song' || k === 'keysTrackId' || same(a[k], b[k])) continue
    if (k === 'fx') {
      const f = Object.keys(b.fx).find((f) => a.fx[f as keyof typeof a.fx] !== b.fx[f as keyof typeof b.fx]) ?? ''
      return { label: FX_NAMES[f] ?? 'EFFECTS', key: `fx:${f}` }
    }
    const label = PROJECT_FIELDS[k] ?? 'EDIT'
    return { label, key: label }
  }
  // Anything else in the song besides its clips, start marker and mode.
  for (const k of Object.keys(b.song) as (keyof Project['song'])[]) {
    if (k !== 'clips' && k !== 'startBar' && k !== 'mode' && !same(a.song[k], b.song[k])) return { label: 'EDIT SONG', key: 'song' }
  }
  return null
}

export type Entry = Change & { before: Project; after: Project; gesture: number; time: number; group?: string }

/** Changes this close together (and to the same thing) merge, e.g. holding an arrow key on a knob. */
export const MERGE_MS = 1000
export const HISTORY_LIMIT = 100

export class History {
  private past: Entry[] = []
  private future: Entry[] = []
  /** After an undo or redo, the next change starts a new step. */
  private sealed = false
  private readonly limit: number
  constructor(limit = HISTORY_LIMIT) {
    this.limit = limit
  }

  /**
   * Records the change from `before` to `after`. `gesture` counts pointer
   * presses and `holding` is whether one is still down: changes to the same
   * thing within one press (a drag), or within MERGE_MS without a new press
   * (arrow keys), merge into one step. `label` names it explicitly (NEW, IMPORT).
   * `group`: changes with the same group merge into one step whenever nothing
   * else happened in between (one pass of note recording).
   */
  record(before: Project, after: Project, gesture: number, holding: boolean, now: number, label?: string, group?: string): void {
    // An explicit name (NEW, IMPORT, CLEAR...) still takes where it happened from the comparison.
    const found = describeChange(before, after)
    const change = label ? { ...found, label, key: label } : found
    if (!change) return // nothing but navigation
    const top = this.past.at(-1)
    const sameGesture = !label && top?.key === change.key && top.gesture === gesture && (holding || now - top.time < MERGE_MS)
    const sameGroup = group !== undefined && top?.group === group
    if (top && !this.sealed && top.after === before && (group !== undefined ? sameGroup : sameGesture)) {
      top.after = after
      top.time = now
      // Back where the step started (a knob turned there and back): no step at all.
      if (!describeChange(top.before, after)) this.past.pop()
      return
    }
    this.sealed = false
    this.past.push({ before, after, ...change, gesture, time: now, ...(group !== undefined ? { group } : {}) })
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }

  /** The step to undo; the caller restores its `before`. */
  undo(): Entry | undefined {
    const e = this.past.pop()
    if (e) {
      this.future.push(e)
      this.sealed = true
    }
    return e
  }

  /** The step to redo; the caller restores its `after`. */
  redo(): Entry | undefined {
    const e = this.future.pop()
    if (e) {
      this.past.push(e)
      this.sealed = true
    }
    return e
  }

  get undoLabel(): string | null {
    return this.past.at(-1)?.label ?? null
  }
  get redoLabel(): string | null {
    return this.future.at(-1)?.label ?? null
  }
}
