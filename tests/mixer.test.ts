import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dbToGain, faderToGain, formatDb, gainToDb, gainToFader, PAN, panGains } from '../src/state/mix.ts'
import { createEmptyProject, DEFAULT_VOLUME } from '../src/state/project.ts'
import { parseProject } from '../src/state/projectIO.ts'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

test('gain and dB convert both ways; silence is -inf', () => {
  near(gainToDb(1), 0)
  near(gainToDb(0.5), -6.0206, 1e-4)
  near(dbToGain(-6.0206), 0.5, 1e-4)
  assert.equal(gainToDb(0), -Infinity)
  assert.equal(dbToGain(-Infinity), 0)
})

test('the fader: top is 0 dB, bottom is silence, and it round-trips', () => {
  assert.equal(gainToFader(1), 1)
  assert.equal(faderToGain(1), 1)
  assert.equal(gainToFader(0), 0)
  assert.equal(faderToGain(0), 0)
  for (const g of [0.002, 0.05, 0.25, 0.5, DEFAULT_VOLUME, 0.99]) near(faderToGain(gainToFader(g)), g, 1e-9)
})

test('the fader is evenly spread in dB, so the top gets most of the travel', () => {
  const pos = (db: number) => gainToFader(dbToGain(db))
  near(pos(0) - pos(-6), pos(-6) - pos(-12), 1e-9)
  assert.ok(pos(-12) > 0.75, '-12 dB is still in the top quarter')
  for (let p = 0.06; p < 1; p += 0.01) assert.ok(faderToGain(p) > faderToGain(p - 0.01), 'moving up is always louder')
})

test('readouts', () => {
  assert.equal(formatDb(1), '0.0')
  assert.equal(formatDb(0.5), '-6.0')
  assert.equal(formatDb(0), '-INF')
  assert.equal(formatDb(1e-5), '-INF')
  assert.deepEqual([-1, -0.25, 0, 0.5].map(PAN.format), ['L100', 'L25', 'C', 'R50'])
})

test('pan and master: defaults for older projects, clamped, and saved', () => {
  const p = createEmptyProject()
  assert.equal(p.master, DEFAULT_VOLUME)
  assert.equal(p.tracks[0].pan, 0)
  // An older project without the fields loads centred at the usual level.
  const { master: _, ...old } = { ...p, tracks: p.tracks.map(({ pan: _p, ...t }) => t) }
  const loaded = parseProject(JSON.parse(JSON.stringify(old)))
  assert.equal(loaded.master, DEFAULT_VOLUME)
  assert.equal(loaded.tracks[0].pan, 0)
  const bad = parseProject(JSON.parse(JSON.stringify({ ...p, master: 7, tracks: [{ ...p.tracks[0], pan: -3 }] })))
  assert.equal(bad.master, 1)
  assert.equal(bad.tracks[0].pan, -1)
  const set = { ...p, master: 0.5, tracks: [{ ...p.tracks[0], pan: 0.25 }] }
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(set))), set)
})

test('pan law: centre is unity on both sides, power stays constant, hard pan is +3 dB on one side', () => {
  const c = panGains(0)
  near(c.left, 1)
  near(c.right, 1)
  for (const p of [-1, -0.6, -0.2, 0.3, 0.8, 1]) {
    const g = panGains(p)
    near(g.left ** 2 + g.right ** 2, 2, 1e-12)
  }
  near(panGains(-1).left, Math.SQRT2)
  near(panGains(-1).right, 0, 1e-12)
  near(panGains(1).right, Math.SQRT2)
  near(panGains(5).right, Math.SQRT2, 1e-12) // clamped
})
