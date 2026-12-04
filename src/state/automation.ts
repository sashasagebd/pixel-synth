/**
 * Automation (Milestone 20): lanes on the song timeline that move a setting
 * while SONG plays. A lane belongs to a track (or to MASTER: the shared
 * effects and the master level) and one setting; its points are (tick,
 * value) with straight ramps between them, drawn and interpolated in the
 * knob's own scale (so a cutoff ramp sweeps evenly in octaves, a fade evenly
 * in dB). Before the first point and after the last, the lane holds that
 * point's value; a lane without points does nothing. Outside SONG playback
 * the knob's own setting is used: playback never changes the project.
 *
 * Pure: the audio side (`audio/automation.ts`) and the Song window use it.
 */

import { BAR_TICKS, MAX_SONG_BARS, PPQ, type Project, type Song, type SynthTrack, type Track } from './project.ts'
import { formatDb, PAN } from './mix.ts'
import { EQ_NAMES, FX_NAMES, SEND_NAMES, SYNTH_NAMES } from './names.ts'
import {
  clampParam,
  ENGINE_ONLY,
  type Engine,
  EQ_PARAMS,
  FX_PARAMS,
  fromKnob,
  type ParamSpec,
  SEND_PARAMS,
  SYNTH_PARAMS,
  type SynthParamKey,
  type SynthParams,
  toKnob,
} from './sound.ts'

export type AutoPoint = { tick: number; value: number }
/** `trackId` null: the MASTER row. `param`: a key from `trackParams` / `MASTER_PARAMS`. */
export type AutoLane = { id: string; trackId: string | null; param: string; points: AutoPoint[] }

export const SONG_TICKS = MAX_SONG_BARS * BAR_TICKS
export const SNAP_TICKS = PPQ // points snap to beats

/** Something a lane can move: its key, a plain name, its range (the knob's), and the project's own value. */
export type AutoParam = {
  key: string
  name: string
  spec: ParamSpec
  /** Only acts while this engine is on (synth tracks). */
  engine?: Engine
  value: (p: Project, t: Track | undefined) => number
  /** Sets the project's own value (the knob's), e.g. from a hardware knob (Milestone 22). */
  set: (p: Project, t: Track, v: number) => Project
}

const onTrack = (p: Project, t: Track, fn: (t: Track) => Track): Project => ({ ...p, tracks: p.tracks.map((x) => (x.id === t.id ? fn(x) : x)) })

export const VOLUME: ParamSpec = { label: 'VOL', min: 0, max: 1, default: 0.8, scale: 'fader', format: (g) => `${formatDb(g)}dB` }

const MIX: AutoParam[] = [
  { key: 'volume', name: 'VOLUME', spec: VOLUME, value: (_, t) => t?.volume ?? 0, set: (p, t, v) => onTrack(p, t, (x) => ({ ...x, volume: v })) },
  { key: 'pan', name: 'PAN', spec: PAN, value: (_, t) => t?.pan ?? 0, set: (p, t, v) => onTrack(p, t, (x) => ({ ...x, pan: v })) },
  ...(Object.keys(SEND_PARAMS) as (keyof typeof SEND_PARAMS)[]).map((k) => ({
    key: `send.${k}`,
    name: SEND_NAMES[k],
    spec: SEND_PARAMS[k],
    value: (_: Project, t: Track | undefined) => t?.sends[k] ?? 0,
    set: (p: Project, t: Track, v: number) => onTrack(p, t, (x) => ({ ...x, sends: { ...x.sends, [k]: v } })),
  })),
  ...(Object.keys(EQ_PARAMS) as (keyof typeof EQ_PARAMS)[]).map((k) => ({
    key: `eq.${k}`,
    name: EQ_NAMES[k],
    spec: EQ_PARAMS[k],
    value: (_: Project, t: Track | undefined) => t?.eq[k] ?? 0,
    set: (p: Project, t: Track, v: number) => onTrack(p, t, (x) => ({ ...x, eq: { ...x.eq, [k]: v } })),
  })),
]

/** The LFO's synced RATE and free RATE share a label on the knob; lanes need them apart. */
const SYNTH_LANE_NAMES: Partial<Record<SynthParamKey, string>> = { lfoDiv: 'LFO RATE SYNC', lfoRate: 'LFO RATE HZ' }
const engineOf = (k: SynthParamKey): Engine | undefined => (ENGINE_ONLY.sub.includes(k) ? 'sub' : ENGINE_ONLY.fm.includes(k) ? 'fm' : undefined)

const SYNTH: AutoParam[] = (Object.keys(SYNTH_PARAMS) as SynthParamKey[]).map((k) => ({
  key: `synth.${k}`,
  name: SYNTH_LANE_NAMES[k] ?? SYNTH_NAMES[k],
  spec: SYNTH_PARAMS[k],
  engine: engineOf(k),
  value: (_, t) => (t?.kind === 'synth' ? t.synth[k] : SYNTH_PARAMS[k].default),
  set: (p, t, v) => onTrack(p, t, (x) => (x.kind === 'synth' ? { ...x, synth: { ...x.synth, [k]: v } } : x)),
}))

export const MASTER_PARAMS: AutoParam[] = [
  { key: 'master', name: 'MASTER LEVEL', spec: { ...VOLUME, label: 'MASTER' }, value: (p) => p.master, set: (p, _, v) => ({ ...p, master: v }) },
  ...(Object.keys(FX_PARAMS) as (keyof typeof FX_PARAMS)[]).map((k) => ({
    key: `fx.${k}`,
    name: FX_NAMES[k],
    spec: FX_PARAMS[k],
    value: (p: Project) => p.fx[k],
    set: (p: Project, _: Track, v: number) => ({ ...p, fx: { ...p.fx, [k]: v } }),
  })),
]

/** What a track's lanes can move: the mix and EQ on every track with a lane; the sound on synth tracks. */
export function trackParams(kind: Track['kind']): AutoParam[] {
  return kind === 'synth' ? [...MIX, ...SYNTH] : MIX
}

/** The parameter a lane moves, or undefined if it doesn't fit its track (or MASTER). */
export function paramOf(p: Pick<Project, 'tracks'>, lane: Pick<AutoLane, 'trackId' | 'param'>): AutoParam | undefined {
  if (lane.trackId === null) return MASTER_PARAMS.find((x) => x.key === lane.param)
  const t = p.tracks.find((x) => x.id === lane.trackId)
  return t && t.kind !== 'input' ? trackParams(t.kind).find((x) => x.key === lane.param) : undefined
}

/**
 * Sets a setting's own (knob) value: a track's (or MASTER's, trackId null).
 * Clamped and snapped to the knob; unchanged project if it doesn't apply.
 */
export function setSetting(p: Project, trackId: string | null, key: string, value: number): Project {
  const param = paramOf(p, { trackId, param: key })
  if (!param || (param.engine && !engineOn(p, trackId, param.engine))) return p
  const t = p.tracks.find((x) => x.id === trackId)
  const v = clampParam(param.spec, value)
  if (param.value(p, t) === v) return p
  return trackId === null ? param.set(p, t as Track, v) : t ? param.set(p, t, v) : p
}

const engineOn = (p: Project, trackId: string | null, engine: Engine) => {
  const t = p.tracks.find((x) => x.id === trackId)
  return t?.kind === 'synth' && t.synth.engine === engine
}

/** Lanes can sit on MASTER and on tracks that have a Song lane (not the live input). */
const laneTrack = (p: Pick<Project, 'tracks'>, id: string | null) => id === null || p.tracks.some((t) => t.id === id && t.kind !== 'input')

/**
 * The lane's value at `tick`: the ramp between the points around it,
 * interpolated in knob position, then snapped to the knob's steps.
 */
export function laneValue(points: readonly AutoPoint[], spec: ParamSpec, tick: number): number {
  const n = points.length
  if (n === 0) return spec.default
  if (tick <= points[0].tick) return clampParam(spec, points[0].value)
  if (tick >= points[n - 1].tick) return clampParam(spec, points[n - 1].value)
  let i = 1
  while (points[i].tick < tick) i++
  const a = points[i - 1]
  const b = points[i]
  if (b.tick === a.tick) return clampParam(spec, b.value)
  const f = (tick - a.tick) / (b.tick - a.tick)
  return fromKnob(spec, toKnob(spec, a.value) + f * (toKnob(spec, b.value) - toKnob(spec, a.value)))
}

/** Does this lane move anything now: it has points, and (engine settings) its engine is on? */
export function laneActs(p: Project, lane: AutoLane): boolean {
  if (lane.points.length === 0) return false
  const param = paramOf(p, lane)
  if (!param) return false
  if (!param.engine) return true
  const t = p.tracks.find((x) => x.id === lane.trackId)
  return t?.kind === 'synth' && t.synth.engine === param.engine
}

/** The lane for a setting, if there is one. */
export const laneFor = (song: Song, trackId: string | null, param: string) => song.lanes.find((l) => l.trackId === trackId && l.param === param)

/**
 * Synth settings that are read when each note starts (envelopes, octave,
 * glide, ...). The others either move sounding notes (CUTOFF, RES, FM
 * AMOUNT) or the whole track (DRIVE, the LFO); see `audio/automation.ts`.
 */
export const LIVE_SYNTH_KEYS: readonly SynthParamKey[] = ['cutoff', 'resonance', 'amount', 'drive', 'lfoDepth', 'lfoRate', 'lfoDiv']

/** A synth track's sound for a note starting at `tick` in SONG mode: its lanes' values for note-start settings. */
export function noteSound(p: Project, track: SynthTrack, tick: number): SynthParams {
  let s = track.synth
  for (const lane of p.song.lanes) {
    if (lane.trackId !== track.id || !lane.param.startsWith('synth.')) continue
    const key = lane.param.slice(6) as SynthParamKey
    if (LIVE_SYNTH_KEYS.includes(key) || !laneActs(p, lane)) continue
    if (s === track.synth) s = { ...s }
    s[key] = laneValue(lane.points, SYNTH_PARAMS[key], tick)
  }
  return s
}

// --- Editing (each returns a new project, or the same one if nothing changed) ---

export const newLaneId = () => `a${Math.random().toString(36).slice(2, 10)}`
const setLanes = (p: Project, lanes: AutoLane[]): Project => ({ ...p, song: { ...p.song, lanes } })
const sortPoints = (pts: AutoPoint[]) => [...pts].sort((a, b) => a.tick - b.tick)

/** Adds an empty lane for a setting (one lane per setting). Returns its id, or null. */
export function addLane(p: Project, trackId: string | null, param: string, id = newLaneId()): { project: Project; id: string | null } {
  if (!laneTrack(p, trackId) || !paramOf(p, { trackId, param }) || laneFor(p.song, trackId, param)) return { project: p, id: null }
  return { project: setLanes(p, [...p.song.lanes, { id, trackId, param, points: [] }]), id }
}

export function removeLane(p: Project, id: string): Project {
  return p.song.lanes.some((l) => l.id === id) ? setLanes(p, p.song.lanes.filter((l) => l.id !== id)) : p
}

/** Replaces a lane's points (kept in order, clamped to the song and the setting's range). */
export function setPoints(p: Project, id: string, points: readonly AutoPoint[]): Project {
  const lane = p.song.lanes.find((l) => l.id === id)
  const param = lane && paramOf(p, lane)
  if (!lane || !param) return p
  const next = sortPoints(points.map((x) => ({ tick: Math.min(SONG_TICKS, Math.max(0, Math.round(x.tick))), value: clampParam(param.spec, x.value) })))
  if (next.length === lane.points.length && next.every((x, i) => x.tick === lane.points[i].tick && x.value === lane.points[i].value)) return p
  return setLanes(p, p.song.lanes.map((l) => (l.id === id ? { ...l, points: next } : l)))
}

/** Adds a point; returns the project and the new point's index in the lane. */
export function addPoint(p: Project, id: string, point: AutoPoint): { project: Project; index: number } {
  const lane = p.song.lanes.find((l) => l.id === id)
  if (!lane) return { project: p, index: -1 }
  const project = setPoints(p, id, [...lane.points, point])
  const pts = project.song.lanes.find((l) => l.id === id)!.points
  // The new point goes after any already at that tick.
  const tick = Math.min(SONG_TICKS, Math.max(0, Math.round(point.tick)))
  let index = pts.findIndex((x) => x.tick > tick)
  index = (index < 0 ? pts.length : index) - 1
  return { project, index }
}

/**
 * Moves point `index` to (tick, value), staying between its neighbours, so a
 * drag never reorders points (and the index stays valid while dragging).
 */
export function movePoint(p: Project, id: string, index: number, tick: number, value: number): Project {
  const lane = p.song.lanes.find((l) => l.id === id)
  if (!lane || !lane.points[index]) return p
  const lo = lane.points[index - 1]?.tick ?? 0
  const hi = lane.points[index + 1]?.tick ?? SONG_TICKS
  const pts = lane.points.map((x, i) => (i === index ? { tick: Math.min(hi, Math.max(lo, tick)), value } : x))
  return setPoints(p, id, pts)
}

export function removePoint(p: Project, id: string, index: number): Project {
  const lane = p.song.lanes.find((l) => l.id === id)
  if (!lane || !lane.points[index]) return p
  return setPoints(p, id, lane.points.filter((_, i) => i !== index))
}

/** +BAR: points from `bar` on move a bar later (past the song's end, they go). */
export function shiftLanesForInsert(lanes: AutoLane[], bar: number): AutoLane[] {
  const at = bar * BAR_TICKS
  return lanes.map((l) =>
    l.points.some((x) => x.tick >= at)
      ? { ...l, points: l.points.map((x) => (x.tick >= at ? { ...x, tick: x.tick + BAR_TICKS } : x)).filter((x) => x.tick <= SONG_TICKS) }
      : l,
  )
}

/** -BAR: points inside bar `bar` go; later ones move a bar earlier. */
export function shiftLanesForDelete(lanes: AutoLane[], bar: number): AutoLane[] {
  const at = bar * BAR_TICKS
  const end = at + BAR_TICKS
  return lanes.map((l) =>
    l.points.some((x) => x.tick >= at)
      ? { ...l, points: l.points.filter((x) => x.tick < at || x.tick >= end).map((x) => (x.tick >= end ? { ...x, tick: x.tick - BAR_TICKS } : x)) }
      : l,
  )
}

/** Validates loaded lanes: never throws. Lanes on missing tracks or settings, and duplicates, are dropped. */
export function parseLanes(raw: unknown, tracks: readonly Track[]): AutoLane[] {
  if (!Array.isArray(raw)) return []
  const lanes: AutoLane[] = []
  const ids = new Set<string>()
  const project = { tracks: [...tracks] }
  for (const x of raw) {
    const r = x as Partial<AutoLane> | null
    if (!r || typeof r.param !== 'string' || (r.trackId !== null && typeof r.trackId !== 'string')) continue
    const trackId = r.trackId
    if (!laneTrack(project, trackId)) continue
    const param = paramOf(project, { trackId, param: r.param })
    if (!param || lanes.some((l) => l.trackId === trackId && l.param === r.param)) continue
    let id = typeof r.id === 'string' && r.id ? r.id.slice(0, 32) : newLaneId()
    if (ids.has(id)) id = newLaneId()
    ids.add(id)
    const points = (Array.isArray(r.points) ? r.points : [])
      .filter((q): q is AutoPoint => !!q && Number.isFinite((q as AutoPoint).tick) && Number.isFinite((q as AutoPoint).value))
      .map((q) => ({ tick: Math.min(SONG_TICKS, Math.max(0, Math.round(q.tick))), value: clampParam(param.spec, q.value) }))
    lanes.push({ id, trackId, param: r.param, points: sortPoints(points) })
  }
  return lanes
}

// --- Recording knob moves (Milestone 20b) ---

/** After a touch is let go, the lane ramps back to its old line over this long (a 16th). */
export const RETURN_TICKS = PPQ / 4
/** Recorded moves are thinned to stay within this much of the knob's travel. */
export const THIN_TOLERANCE = 0.01

/**
 * The fewest points that keep the line within `tolerance` of every recorded
 * one, measured in knob position (Ramer-Douglas-Peucker, vertical distance).
 */
export function thinPoints(points: readonly AutoPoint[], spec: ParamSpec, tolerance = THIN_TOLERANCE): AutoPoint[] {
  if (points.length <= 2) return [...points]
  const k = points.map((x) => toKnob(spec, x.value))
  const keep = new Set([0, points.length - 1])
  const split = (a: number, b: number) => {
    let worst = -1
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const span = points[b].tick - points[a].tick
      const f = span > 0 ? (points[i].tick - points[a].tick) / span : 0
      const d = Math.abs(k[i] - (k[a] + f * (k[b] - k[a])))
      if (d > worst) [worst, at] = [d, i]
    }
    if (worst <= tolerance) return
    keep.add(at)
    split(a, at)
    split(at, b)
  }
  split(0, points.length - 1)
  return points.filter((_, i) => keep.has(i))
}

/**
 * Writes one touch into a setting's lane (creating the lane if needed):
 * the recorded moves replace the lane from where the touch began to a 16th
 * after it ended, where the lane ramps back to its old line. The old line is
 * the lane as it was, or (no points yet) `knob`, the knob's own value, so the
 * song before and after the touch sounds as it did.
 */
export function recordTouch(p: Project, trackId: string | null, key: string, samples: readonly AutoPoint[], knob: number): Project {
  if (samples.length === 0) return p
  let lane = laneFor(p.song, trackId, key)
  if (!lane) {
    const r = addLane(p, trackId, key)
    if (!r.id) return p
    p = r.project
    lane = p.song.lanes.find((l) => l.id === r.id)!
  }
  const param = paramOf(p, lane)
  if (!param) return p
  const before = lane.points
  const old = (tick: number) => (before.length > 0 ? laneValue(before, param.spec, tick) : knob)
  const sorted = sortPoints(samples.map((x) => ({ tick: Math.max(0, Math.round(x.tick)), value: x.value })))
  const start = sorted[0].tick
  const back = Math.min(SONG_TICKS, sorted[sorted.length - 1].tick + RETURN_TICKS)
  const kept = before.filter((x) => x.tick < start || x.tick > back)
  const written = [{ tick: start, value: old(start) }, ...thinPoints(sorted, param.spec), { tick: back, value: old(back) }]
  return setPoints(p, lane.id, [...kept, ...written])
}
