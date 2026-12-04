/**
 * The song (Milestone 13b): pattern clips on per-track lanes. Pure operations
 * on a project; each returns a new project, or the same one if the action
 * isn't possible. Clips in a lane never overlap. Units are whole bars.
 */

import { parseLanes, shiftLanesForDelete, shiftLanesForInsert } from './automation.ts'
import { BAR_TICKS, type Clip, MAX_PATTERNS, MAX_SONG_BARS, type Project, type Song, type Track } from './project.ts'

export const newClipId = () => `c${Math.random().toString(36).slice(2, 10)}`

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)))

export const clipEnd = (c: Clip) => c.startBar + c.bars

/** A track's clips, in order along its lane. */
export const clipsOf = (song: Song, trackId: string) => song.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startBar - b.startBar)

/** Where the song ends: the end of its last clip, in bars (0 if empty). */
export const songEndBar = (song: Song) => song.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)
export const songEndTick = (song: Song) => songEndBar(song) * BAR_TICKS

/** Lanes are for tracks that hold patterns. */
export const hasLane = (t: Track) => t.kind !== 'input'

/** The free room around `bar` in a lane: [from, to) bars, or null if `bar` is inside a clip. */
function roomAt(song: Song, trackId: string, bar: number, ignore?: string): { from: number; to: number } | null {
  let from = 0
  let to = MAX_SONG_BARS
  for (const c of clipsOf(song, trackId)) {
    if (c.id === ignore) continue
    if (bar >= c.startBar && bar < clipEnd(c)) return null
    if (clipEnd(c) <= bar) from = Math.max(from, clipEnd(c))
    else to = Math.min(to, c.startBar)
  }
  return { from, to }
}

const setSong = (p: Project, song: Partial<Song>): Project => ({ ...p, song: { ...p.song, ...song } })
const mapClip = (p: Project, id: string, fn: (c: Clip) => Clip): Project => setSong(p, { clips: p.song.clips.map((c) => (c.id === id ? fn(c) : c)) })

/**
 * Places the track's current pattern at `bar`, one pass long (shortened if the
 * next clip is nearer). Returns the new clip's id, or null if `bar` is taken.
 */
export function addClip(p: Project, trackId: string, bar: number, id = newClipId()): { project: Project; id: string | null } {
  const track = p.tracks.find((t) => t.id === trackId)
  const start = clampInt(bar, 0, MAX_SONG_BARS - 1)
  const room = track && hasLane(track) ? roomAt(p.song, trackId, start) : null
  if (!track || !room) return { project: p, id: null }
  const clip: Clip = { id, trackId, pattern: track.pattern, startBar: start, bars: Math.min(track.lengthBars, room.to - start) }
  return { project: setSong(p, { clips: [...p.song.clips, clip] }), id }
}

/** Moves a clip along its lane, if it fits there without overlapping. */
export function moveClip(p: Project, id: string, bar: number): Project {
  const c = p.song.clips.find((x) => x.id === id)
  if (!c) return p
  const start = clampInt(bar, 0, MAX_SONG_BARS - c.bars)
  if (start === c.startBar) return p
  const fits = clipsOf(p.song, c.trackId).every((o) => o.id === id || clipEnd(o) <= start || o.startBar >= start + c.bars)
  return fits ? mapClip(p, id, (x) => ({ ...x, startBar: start })) : p
}

/** Stretches (repeats) or shortens a clip from its right edge, up to the next clip. */
export function resizeClip(p: Project, id: string, bars: number): Project {
  const c = p.song.clips.find((x) => x.id === id)
  if (!c) return p
  const next = clipsOf(p.song, c.trackId).find((o) => o.id !== id && o.startBar >= clipEnd(c))
  const max = (next ? next.startBar : MAX_SONG_BARS) - c.startBar
  const len = clampInt(bars, 1, max)
  return len === c.bars ? p : mapClip(p, id, (x) => ({ ...x, bars: len }))
}

export function removeClip(p: Project, id: string): Project {
  return p.song.clips.some((c) => c.id === id) ? setSong(p, { clips: p.song.clips.filter((c) => c.id !== id) }) : p
}

export function setClipPattern(p: Project, id: string, pattern: number): Project {
  return mapClip(p, id, (c) => ({ ...c, pattern: clampInt(pattern, 0, MAX_PATTERNS - 1) }))
}

export const setSongStart = (p: Project, bar: number): Project => setSong(p, { startBar: clampInt(bar, 0, MAX_SONG_BARS - 1) })
export const setSongMode = (p: Project, mode: Song['mode']): Project => setSong(p, { mode })

// --- Milestone 18: several clips at once, copies, and bars ---

/** Would these clips fit (inside the song, no overlap with `others` in their lanes)? */
function fits(placed: readonly Clip[], others: readonly Clip[]): boolean {
  return placed.every(
    (c) =>
      c.startBar >= 0 &&
      clipEnd(c) <= MAX_SONG_BARS &&
      others.every((o) => o.trackId !== c.trackId || clipEnd(o) <= c.startBar || o.startBar >= clipEnd(c)) &&
      placed.every((d) => d === c || d.trackId !== c.trackId || clipEnd(d) <= c.startBar || d.startBar >= clipEnd(c)),
  )
}

/** The largest move towards `delta` (same direction) at which the clips fit; 0 if none. */
function fittingDelta(originals: readonly Clip[], others: readonly Clip[], delta: number): number {
  for (let d = delta; d !== 0; d -= Math.sign(d)) {
    if (fits(originals.map((c) => ({ ...c, startBar: c.startBar + d })), others)) return d
  }
  return 0
}

/**
 * Moves clips (as they were when the drag began: `originals`) by `delta`
 * bars, as a group. If they'd overlap other clips or leave the song, they go
 * as far as they can.
 */
export function moveClips(p: Project, originals: readonly Clip[], delta: number): Project {
  const ids = new Set(originals.map((c) => c.id))
  const others = p.song.clips.filter((c) => !ids.has(c.id))
  const d = fittingDelta(originals, others, Math.round(delta))
  const moved = new Map(originals.map((c) => [c.id, { ...c, startBar: c.startBar + d }]))
  const clips = p.song.clips.map((c) => moved.get(c.id) ?? c)
  return clips.every((c, i) => c.startBar === p.song.clips[i].startBar) ? p : setSong(p, { clips })
}

/** Alt-drag: copies of `originals` placed `delta` bars away, where they fit (the originals stay). */
export function copyClipsBy(p: Project, originals: readonly Clip[], delta: number): { project: Project; ids: string[] } {
  const d = fittingDelta(originals, p.song.clips, Math.round(delta))
  if (d === 0) return { project: p, ids: [] }
  const copies = originals.map((c) => ({ ...c, id: newClipId(), startBar: c.startBar + d }))
  return { project: setSong(p, { clips: [...p.song.clips, ...copies] }), ids: copies.map((c) => c.id) }
}

/**
 * Places clips, replacing what's in the way in their lanes: clips starting
 * inside a new one are removed, a clip running into one is cut short there.
 * Parts past the song's end are cut. Returns the new clips' ids.
 */
export function placeClips(p: Project, items: readonly Omit<Clip, 'id'>[]): { project: Project; ids: string[] } {
  const lanes = new Set(p.tracks.filter(hasLane).map((t) => t.id))
  const placed = items
    .filter((c) => lanes.has(c.trackId) && c.startBar >= 0 && c.startBar < MAX_SONG_BARS)
    .map((c) => ({ ...c, id: newClipId(), bars: Math.min(c.bars, MAX_SONG_BARS - c.startBar) }))
  if (placed.length === 0) return { project: p, ids: [] }
  const kept: Clip[] = []
  for (const o of p.song.clips) {
    let keep: Clip | null = o
    for (const c of placed) {
      if (!keep || c.trackId !== keep.trackId || clipEnd(keep) <= c.startBar || keep.startBar >= clipEnd(c)) continue
      keep = keep.startBar < c.startBar ? { ...keep, bars: c.startBar - keep.startBar } : null
    }
    if (keep) kept.push(keep)
  }
  return { project: setSong(p, { clips: [...kept, ...placed] }), ids: placed.map((c) => c.id) }
}

/** The clips as clipboard entries: lane, pattern, length, and distance from the first one. */
export function copyClips(p: Project, ids: ReadonlySet<string>): { trackId: string; pattern: number; offset: number; bars: number }[] {
  const chosen = p.song.clips.filter((c) => ids.has(c.id))
  if (chosen.length === 0) return []
  const first = Math.min(...chosen.map((c) => c.startBar))
  return chosen.map((c) => ({ trackId: c.trackId, pattern: c.pattern, offset: c.startBar - first, bars: c.bars }))
}

/** Pastes copied clips starting at `bar` (the start marker), each in its own lane. */
export function pasteClips(p: Project, copies: readonly { trackId: string; pattern: number; offset: number; bars: number }[], bar: number) {
  return placeClips(p, copies.map((c) => ({ trackId: c.trackId, pattern: c.pattern, startBar: bar + c.offset, bars: c.bars })))
}

/** Ctrl+D: the selected clips again, right after themselves (moved by the selection's length). */
export function duplicateClips(p: Project, ids: ReadonlySet<string>) {
  const chosen = p.song.clips.filter((c) => ids.has(c.id))
  if (chosen.length === 0) return { project: p, ids: [] as string[] }
  const span = Math.max(...chosen.map(clipEnd)) - Math.min(...chosen.map((c) => c.startBar))
  return placeClips(p, chosen.map((c) => ({ trackId: c.trackId, pattern: c.pattern, startBar: c.startBar + span, bars: c.bars })))
}

/**
 * +BAR: an empty bar at `bar`; everything from there moves a bar later. A clip
 * across it is split: its part after `bar` continues a bar later.
 */
export function insertBar(p: Project, bar: number): Project {
  const clips: Clip[] = []
  let changed = false
  for (const c of p.song.clips) {
    if (clipEnd(c) <= bar) clips.push(c)
    else if (c.startBar >= bar) {
      changed = true
      if (clipEnd(c) < MAX_SONG_BARS) clips.push({ ...c, startBar: c.startBar + 1 })
    } else {
      changed = true
      clips.push({ ...c, bars: bar - c.startBar })
      if (bar + 1 < MAX_SONG_BARS) clips.push({ ...c, id: newClipId(), startBar: bar + 1, bars: Math.min(clipEnd(c) - bar, MAX_SONG_BARS - bar - 1) })
    }
  }
  const lanes = shiftLanesForInsert(p.song.lanes, bar)
  changed ||= lanes.some((l, i) => l !== p.song.lanes[i])
  return changed ? setSong(p, { clips, lanes }) : p
}

/** -BAR: removes bar `bar`; clips across it get a bar shorter, everything after moves a bar earlier. */
export function deleteBar(p: Project, bar: number): Project {
  const clips: Clip[] = []
  let changed = false
  for (const c of p.song.clips) {
    if (clipEnd(c) <= bar) clips.push(c)
    else if (c.startBar > bar) {
      changed = true
      clips.push({ ...c, startBar: c.startBar - 1 })
    } else {
      changed = true
      if (c.bars > 1) clips.push({ ...c, bars: c.bars - 1 })
    }
  }
  const lanes = shiftLanesForDelete(p.song.lanes, bar)
  changed ||= lanes.some((l, i) => l !== p.song.lanes[i])
  return changed ? setSong(p, { clips, lanes }) : p
}

/** Drops a deleted track's clips and automation lanes. */
export const removeTrackClips = (song: Song, trackId: string): Song => ({
  ...song,
  clips: song.clips.filter((c) => c.trackId !== trackId),
  lanes: song.lanes.filter((l) => l.trackId !== trackId),
})

/**
 * Validates a loaded song: never throws. Clips on tracks that don't exist (or
 * have no lane) are dropped, values are clamped, and overlaps are removed
 * (the earlier clip in a lane wins).
 */
export function parseSong(raw: unknown, tracks: readonly Track[]): Song {
  const r = (raw ?? {}) as Partial<Song>
  const lanes = new Set(tracks.filter(hasLane).map((t) => t.id))
  const clips: Clip[] = []
  const seen = new Set<string>()
  const list = Array.isArray(r.clips) ? [...r.clips] : []
  const parsed = list
    .map((x): Clip | null => {
      const c = x as Partial<Clip> | null
      if (!c || typeof c.trackId !== 'string' || !lanes.has(c.trackId) || !isNum(c.startBar) || !isNum(c.bars)) return null
      const startBar = clampInt(c.startBar, 0, MAX_SONG_BARS - 1)
      return {
        id: typeof c.id === 'string' && c.id ? c.id.slice(0, 32) : newClipId(),
        trackId: c.trackId,
        pattern: isNum(c.pattern) ? clampInt(c.pattern, 0, MAX_PATTERNS - 1) : 0,
        startBar,
        bars: clampInt(c.bars, 1, MAX_SONG_BARS - startBar),
      }
    })
    .filter((c): c is Clip => c !== null)
    .sort((a, b) => a.startBar - b.startBar)
  for (const c of parsed) {
    if (seen.has(c.id)) c.id = newClipId()
    const overlaps = clips.some((o) => o.trackId === c.trackId && o.startBar < clipEnd(c) && c.startBar < clipEnd(o))
    if (overlaps) continue
    seen.add(c.id)
    clips.push(c)
  }
  return {
    clips,
    startBar: isNum(r.startBar) ? clampInt(r.startBar, 0, MAX_SONG_BARS - 1) : 0,
    mode: r.mode === 'song' ? 'song' : 'loop',
    lanes: parseLanes(r.lanes, tracks),
  }
}

/** The clip playing on a track at `tick` (SONG mode), if any. */
export function clipAt(song: Song, trackId: string, tick: number): Clip | undefined {
  const bar = tick / BAR_TICKS
  return song.clips.find((c) => c.trackId === trackId && bar >= c.startBar && bar < clipEnd(c))
}
