import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addLane,
  addPoint,
  laneActs,
  laneValue,
  MASTER_PARAMS,
  movePoint,
  noteSound,
  paramOf,
  recordTouch,
  removeLane,
  RETURN_TICKS,
  removePoint,
  setPoints,
  SONG_TICKS,
  thinPoints,
  trackParams,
  VOLUME,
} from '../src/state/automation.ts'
import { describeChange } from '../src/state/history.ts'
import { BAR_TICKS, createEmptyProject, createTrack, type Project, type SynthTrack } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'
import { deleteBar, insertBar } from '../src/state/song.ts'
import { FX_PARAMS, SYNTH_PARAMS } from '../src/state/sound.ts'
import { removeTrack } from '../src/state/tracks.ts'

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`)

function setup() {
  const p = createEmptyProject()
  const drums = createTrack('drum', 'Drums', 1, 'd1')
  const input = createTrack('input', 'Guitar', 2, 'in')
  return { p: { ...p, tracks: [...p.tracks, drums, input] } as Project, synth: p.tracks[0] as SynthTrack, drums, input }
}

/** A project with one lane on `trackId` for `param`, with these points. */
function withLane(p: Project, trackId: string | null, param: string, points: { tick: number; value: number }[]) {
  const { project, id } = addLane(p, trackId, param)
  assert.ok(id, `lane ${param}`)
  return { project: setPoints(project, id, points), id }
}

test('a lane holds its first and last values, and ramps in between', () => {
  const spec = SYNTH_PARAMS.resonance // linear 0..20
  const pts = [
    { tick: 100, value: 2 },
    { tick: 300, value: 12 },
  ]
  assert.equal(laneValue(pts, spec, 0), 2)
  close(laneValue(pts, spec, 200), 7)
  assert.equal(laneValue(pts, spec, 5000), 12)
  assert.equal(laneValue([], spec, 10), spec.default)
  // Two points at one tick: a jump.
  assert.equal(laneValue([{ tick: 0, value: 1 }, { tick: 50, value: 3 }, { tick: 50, value: 9 }], spec, 50), 9)
})

test('ramps follow the knob: octaves for cutoff, dB for levels, steps for stepped knobs', () => {
  // Cutoff 100 Hz -> 1600 Hz: halfway is 400 Hz (2 octaves of 4), not 850 Hz.
  close(laneValue([{ tick: 0, value: 100 }, { tick: 100, value: 1600 }], SYNTH_PARAMS.cutoff, 50), 400)
  // A fade from 0 dB to -24 dB passes -12 dB halfway.
  const half = laneValue([{ tick: 0, value: 1 }, { tick: 100, value: 10 ** (-24 / 20) }], VOLUME, 50)
  close(20 * Math.log10(half), -12, 1e-3)
  // Delay TIME moves in whole steps.
  const steps = laneValue([{ tick: 0, value: 1 }, { tick: 100, value: 4 }], FX_PARAMS.delaySteps, 40)
  assert.equal(steps, Math.round(steps))
})

test('lanes: one per setting, on tracks with a Song lane and on MASTER', () => {
  const { p, synth, drums, input } = setup()
  let r = addLane(p, synth.id, 'synth.cutoff')
  assert.ok(r.id)
  assert.equal(addLane(r.project, synth.id, 'synth.cutoff').id, null) // one per setting
  assert.equal(addLane(p, drums.id, 'synth.cutoff').id, null) // kits have no synth
  assert.ok(addLane(p, drums.id, 'volume').id)
  assert.equal(addLane(p, input.id, 'volume').id, null) // the live input has no Song lane
  assert.ok(addLane(p, null, 'fx.reverbDecay').id)
  assert.equal(addLane(p, null, 'volume').id, null)
  assert.equal(addLane(p, 'nope', 'volume').id, null)
  r = addLane(p, null, 'master')
  assert.equal(removeLane(r.project, r.id!).song.lanes.length, 0)
  assert.ok(trackParams('synth').length > trackParams('drum').length)
  assert.ok(MASTER_PARAMS.some((x) => x.key === 'fx.delaySteps'))
})

test('points: added in order, moved between their neighbours, removed; values clamped', () => {
  const { p, synth } = setup()
  let { project: q, id } = withLane(p, synth.id, 'synth.resonance', [{ tick: 0, value: 1 }, { tick: 400, value: 5 }])
  const added = addPoint(q, id, { tick: 200, value: 99 })
  q = added.project
  assert.equal(added.index, 1)
  const pts = () => q.song.lanes[0].points
  assert.deepEqual(pts(), [{ tick: 0, value: 1 }, { tick: 200, value: 20 }, { tick: 400, value: 5 }])
  q = movePoint(q, id, 1, 900, 3) // can't pass the next point
  assert.deepEqual(pts()[1], { tick: 400, value: 3 })
  q = movePoint(q, id, 0, -50, 0)
  assert.equal(pts()[0].tick, 0)
  q = removePoint(q, id, 1)
  assert.equal(pts().length, 2)
  assert.equal(setPoints(q, id, pts()), q) // nothing changed: same project
})

test('a lane acts once it has points, and engine settings only on their engine', () => {
  const { p, synth } = setup()
  const { project: q, id } = withLane(p, synth.id, 'synth.amount', [])
  const lane = () => q2.song.lanes.find((l) => l.id === id)!
  let q2 = q
  assert.equal(laneActs(q2, lane()), false) // no points
  q2 = setPoints(q, id, [{ tick: 0, value: 4 }])
  assert.equal(laneActs(q2, lane()), false) // FM AMOUNT on the SUB engine
  q2 = { ...q2, tracks: q2.tracks.map((t) => (t.kind === 'synth' ? { ...t, synth: { ...t.synth, engine: 'fm' as const } } : t)) }
  assert.equal(laneActs(q2, lane()), true)
  assert.equal(paramOf(q2, lane())?.name, 'FM AMOUNT')
})

test('note-start settings come from lanes; live ones (cutoff) and other tracks are left alone', () => {
  const { p, synth } = setup()
  let q = withLane(p, synth.id, 'synth.attack', [{ tick: 0, value: 0.01 }, { tick: BAR_TICKS, value: 1 }]).project
  q = withLane(q, synth.id, 'synth.cutoff', [{ tick: 0, value: 200 }]).project
  const t = q.tracks[0] as SynthTrack
  const s = noteSound(q, t, BAR_TICKS * 2)
  assert.equal(s.attack, 1)
  assert.equal(s.cutoff, t.synth.cutoff) // moved live, by an offset, not per note
  assert.equal(noteSound(setup().p, synth, 0), synth.synth) // no lanes: the knobs, same object
})

test('+BAR and -BAR shift points with the bars; deleting a track deletes its lanes', () => {
  const { p, synth, drums } = setup()
  let q = withLane(p, synth.id, 'volume', [
    { tick: 0, value: 0.5 },
    { tick: BAR_TICKS + 10, value: 0.6 },
    { tick: 3 * BAR_TICKS, value: 0.7 },
  ]).project
  q = withLane(q, drums.id, 'pan', [{ tick: 0, value: 0 }]).project
  const ins = insertBar(q, 1)
  assert.deepEqual(ins.song.lanes[0].points.map((x) => x.tick), [0, 2 * BAR_TICKS + 10, 4 * BAR_TICKS])
  const del = deleteBar(q, 1)
  assert.deepEqual(del.song.lanes[0].points.map((x) => x.tick), [0, 2 * BAR_TICKS]) // the point inside bar 2 goes
  assert.deepEqual(removeTrack(q, drums.id).song.lanes.map((l) => l.trackId), [synth.id])
})

test('lanes survive save and load; bad lanes are dropped or fixed', () => {
  const { p, synth } = setup()
  let q = withLane(p, synth.id, 'synth.cutoff', [{ tick: 0, value: 300 }, { tick: 768, value: 5000 }]).project
  q = withLane(q, null, 'fx.delayFeedback', [{ tick: 96, value: 0.5 }]).project
  q = { ...q, song: { ...q.song, mode: 'song' } }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(q))), q)

  const bad = {
    ...q,
    song: {
      ...q.song,
      lanes: [
        { id: 'a', trackId: synth.id, param: 'synth.cutoff', points: [{ tick: 500, value: 99999 }, { tick: -5, value: 100 }, { tick: 'x', value: 1 }] },
        { id: 'b', trackId: synth.id, param: 'synth.cutoff', points: [] }, // a second lane for the same setting
        { id: 'c', trackId: 'gone', param: 'volume', points: [] },
        { id: 'd', trackId: synth.id, param: 'synth.wave', points: [] }, // switches can't be automated
        { id: 'e', trackId: null, param: 'master', points: [{ tick: SONG_TICKS * 2, value: 2 }] },
        { id: 'f', trackId: 'in', param: 'volume', points: [] }, // the live input has no lanes
        null,
      ],
    },
  }
  const lanes = parseProject(JSON.parse(JSON.stringify(bad))).song.lanes
  assert.deepEqual(lanes.map((l) => l.id), ['a', 'e'])
  assert.deepEqual(lanes[0].points, [{ tick: 0, value: 100 }, { tick: 500, value: SYNTH_PARAMS.cutoff.max }])
  assert.deepEqual(lanes[1].points, [{ tick: SONG_TICKS, value: 1 }])
})

test('lane edits are named for undo', () => {
  const { p, synth } = setup()
  const { project: q, id } = addLane(p, synth.id, 'synth.cutoff')
  assert.equal(describeChange(p, q)?.label, 'ADD LANE CUTOFF (SYNTH 1)')
  const q2 = setPoints(q, id!, [{ tick: 0, value: 500 }])
  assert.equal(describeChange(q, q2)?.label, 'AUTOMATION CUTOFF (SYNTH 1)')
  assert.equal(describeChange(q2, removeLane(q2, id!))?.label, 'DELETE LANE CUTOFF (SYNTH 1)')
  const m = addLane(p, null, 'fx.reverbDecay').project
  assert.equal(describeChange(p, m)?.label, 'ADD LANE REVERB SIZE (MASTER)')
})

test('recorded moves are thinned to the fewest points within 1% of the knob', () => {
  const spec = SYNTH_PARAMS.resonance // 0..20
  // A straight ramp recorded at every tick: just its two ends.
  const ramp = Array.from({ length: 100 }, (_, i) => ({ tick: i, value: i / 5 }))
  assert.deepEqual(thinPoints(ramp, spec), [ramp[0], ramp[99]])
  // A corner is kept.
  const corner = [...Array.from({ length: 50 }, (_, i) => ({ tick: i, value: i / 5 })), ...Array.from({ length: 50 }, (_, i) => ({ tick: 50 + i, value: 10 - i / 5 }))]
  const thin = thinPoints(corner, spec)
  assert.ok(thin.length >= 3 && thin.length <= 4, `${thin.length}`)
  for (const pt of corner) assert.ok(Math.abs(laneValue(thin, spec, pt.tick) - pt.value) <= 0.01 * 20 + 1e-9)
})

test('a recorded touch replaces its stretch, then ramps back to the old line', () => {
  const { p, synth } = setup()
  const spec = SYNTH_PARAMS.resonance
  const { project: q } = withLane(p, synth.id, 'synth.resonance', [{ tick: 0, value: 2 }, { tick: 2000, value: 2 }, { tick: 4000, value: 10 }])
  const samples = [{ tick: 1000, value: 5 }, { tick: 1100, value: 15 }, { tick: 1500, value: 15 }]
  const r = recordTouch(q, synth.id, 'synth.resonance', samples, 4)
  const pts = r.song.lanes[0].points
  // Before the touch: unchanged.
  close(laneValue(pts, spec, 500), 2)
  // During: what was played.
  close(laneValue(pts, spec, 1300), 15)
  // A 16th after letting go: back on the old line (which ramps 2 -> 10 from 2000 to 4000, so 2 here), and on after it.
  close(laneValue(pts, spec, 1500 + RETURN_TICKS), 2)
  close(laneValue(pts, spec, 3000), 6)
  assert.equal(describeChange(q, r)?.label, 'AUTOMATION RESONANCE (SYNTH 1)')
})

test('a touch on a setting without a lane creates one, keeping the knob value around it', () => {
  const { p, synth } = setup()
  const knob = synth.synth.cutoff
  const r = recordTouch(p, synth.id, 'synth.cutoff', [{ tick: 960, value: 500 }, { tick: 1200, value: 8000 }], knob)
  const lane = r.song.lanes[0]
  assert.equal(lane.param, 'synth.cutoff')
  const spec = SYNTH_PARAMS.cutoff
  close(laneValue(lane.points, spec, 0), knob)
  close(laneValue(lane.points, spec, 1200), 8000)
  close(laneValue(lane.points, spec, 1200 + RETURN_TICKS), knob)
  assert.equal(recordTouch(p, synth.id, 'synth.cutoff', [], knob), p) // nothing played
})
