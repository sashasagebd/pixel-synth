/**
 * The song (Milestone 13b): pattern clips on per-track lanes. Pure operations
 * on a project; each returns a new project, or the same one if the action
 * isn't possible. Clips in a lane never overlap. Units are whole bars.
 */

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

/** Drops a deleted track's clips. */
export const removeTrackClips = (song: Song, trackId: string): Song => ({ ...song, clips: song.clips.filter((c) => c.trackId !== trackId) })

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
  }
}

/** The clip playing on a track at `tick` (SONG mode), if any. */
export function clipAt(song: Song, trackId: string, tick: number): Clip | undefined {
  const bar = tick / BAR_TICKS
  return song.clips.find((c) => c.trackId === trackId && bar >= c.startBar && bar < clipEnd(c))
}
