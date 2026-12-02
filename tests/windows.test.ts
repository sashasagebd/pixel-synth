import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampRect, collides, compact } from '../src/windows/layout.ts'
import {
  canOpen,
  closeWindow,
  defaultLayout,
  type Layout,
  moveWindow,
  openWindow,
  parkWindow,
  parseLayout,
  resizeWindow,
  type Win,
} from '../src/windows/store.ts'
import { MAX_GRID_WINDOWS, WINDOW_SPECS } from '../src/windows/types.ts'

const r = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h })
const pos = (items: { id: string; x: number; y: number }[]) =>
  Object.fromEntries(items.map((i) => [i.id, [i.x, i.y]]))

function noOverlaps(l: Layout) {
  const grid = l.windows.filter((w) => !w.parked)
  for (const a of grid) for (const b of grid) if (a !== b) assert.ok(!collides(a, b), `${a.type} overlaps ${b.type}`)
}

// --- Grid geometry ---

test('compact floats items up into gaps', () => {
  const out = compact([r('a', 0, 5, 10, 4), r('b', 0, 20, 10, 4), r('c', 20, 9, 5, 5)])
  assert.deepEqual(pos(out), { a: [0, 0], b: [0, 4], c: [20, 0] })
})

test('compact: the priority item wins a tie and pushes the other down', () => {
  const out = compact([r('a', 0, 0, 10, 4), r('b', 0, 0, 10, 4)], 'b')
  assert.deepEqual(pos(out), { a: [0, 4], b: [0, 0] })
})

test('compact keeps side-by-side items side by side', () => {
  const out = compact([r('a', 0, 3, 10, 10), r('b', 10, 7, 10, 10)])
  assert.deepEqual(pos(out), { a: [0, 0], b: [10, 0] })
})

test('clampRect enforces min size and keeps windows inside the columns', () => {
  assert.deepEqual(clampRect({ x: 95, y: -3, w: 20, h: 2 }, 100, { w: 10, h: 8 }), { x: 80, y: 0, w: 20, h: 8 })
  assert.deepEqual(clampRect({ x: 0, y: 0, w: 500, h: 10 }, 100, { w: 10, h: 8 }), { x: 0, y: 0, w: 100, h: 10 })
})

// --- Layout operations ---

const COLS = 120
const byType = (l: Layout, t: Win['type']) => l.windows.find((w) => w.type === t)!

test('default layout has no overlaps and parks settings', () => {
  const l = defaultLayout()
  noOverlaps(l)
  assert.equal(byType(l, 'settings').parked, true)
})

test('single-instance types cannot be opened twice', () => {
  const l = defaultLayout()
  assert.equal(canOpen(l, 'keyboard'), 'already-open')
  assert.equal(openWindow(l, 'keyboard', { x: 0, y: 0 }, COLS), l)
  // Parked counts as open too: restore it instead of making a second one.
  assert.equal(canOpen(l, 'settings'), 'already-open')
})

test('closing a window frees its type to open again', () => {
  const l = defaultLayout()
  const closed = closeWindow(l, byType(l, 'keyboard').id)
  assert.equal(canOpen(closed, 'keyboard'), null)
  const reopened = openWindow(closed, 'keyboard', { x: 0, y: 0 }, COLS)
  noOverlaps(reopened)
  assert.equal(byType(reopened, 'keyboard').y, 0)
})

test('moving a window onto another pushes the other one down', () => {
  const l = defaultLayout()
  const midi = byType(l, 'midi')
  const moved = moveWindow(l, midi.id, { x: 0, y: 0 }, COLS)
  noOverlaps(moved)
  assert.equal(byType(moved, 'midi').y, 0)
  assert.ok(byType(moved, 'keyboard').y >= midi.h)
})

test('parking removes a window from the grid and the rest float up', () => {
  const l = defaultLayout()
  const parked = parkWindow(l, byType(l, 'keyboard').id)
  assert.equal(byType(parked, 'keyboard').parked, true)
  assert.equal(byType(parked, 'midi').y, 0)
})

test('dragging a parked window onto the grid restores it', () => {
  const l = defaultLayout()
  const restored = moveWindow(l, byType(l, 'settings').id, { x: 90, y: 0 }, COLS)
  assert.equal(byType(restored, 'settings').parked, false)
  noOverlaps(restored)
})

test('resizing respects the minimum size and pushes neighbours', () => {
  const l = defaultLayout()
  const kb = byType(l, 'keyboard')
  const tiny = resizeWindow(l, kb.id, { w: 1, h: 1 }, COLS)
  assert.deepEqual([byType(tiny, 'keyboard').w, byType(tiny, 'keyboard').h], [WINDOW_SPECS.keyboard.min.w, WINDOW_SPECS.keyboard.min.h])
  const tall = resizeWindow(l, kb.id, { w: kb.w, h: 40 }, COLS)
  noOverlaps(tall)
  assert.equal(byType(tall, 'midi').y, 40)
})

test('the grid cap blocks restoring a parked window', () => {
  const full: Layout = {
    version: 1,
    dockCollapsed: false,
    windows: [
      ...Array.from({ length: MAX_GRID_WINDOWS }, (_, i): Win => ({
        id: `k${i}`, type: 'keyboard', parked: false, x: 0, y: i * 20, w: 30, h: 20,
      })),
      { id: 's', type: 'settings', parked: true, x: 0, y: 0, w: 52, h: 44 },
    ],
  }
  assert.equal(moveWindow(full, 's', { x: 0, y: 0 }, COLS), full)
})

// --- Loading saved layouts ---

test('a saved layout round-trips', () => {
  const l = moveWindow(defaultLayout(), defaultLayout().windows[0].id, { x: 3, y: 0 }, COLS)
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(l))), l)
})

test('bad saved data falls back to the default layout', () => {
  for (const bad of [null, 'x', { version: 2, windows: [] }, { version: 1, windows: [] }]) {
    assert.deepEqual(parseLayout(bad).windows.map((w) => w.type), defaultLayout().windows.map((w) => w.type))
  }
})

test('loading drops unknown types, duplicates and malformed entries, and fixes overlaps', () => {
  const l = parseLayout({
    version: 1,
    windows: [
      { id: 'a', type: 'keyboard', x: 0, y: 0, w: 72, h: 22, parked: false },
      { id: 'b', type: 'keyboard', x: 0, y: 30, w: 72, h: 22, parked: false }, // duplicate single type
      { id: 'c', type: 'oscilloscope', x: 0, y: 0, w: 10, h: 10, parked: false }, // unknown
      { id: 'd', type: 'midi', x: 'nope', y: 0, w: 10, h: 10, parked: false }, // malformed
      { id: 'e', type: 'meter', x: 0, y: 0, w: 1, h: 1, parked: false }, // overlaps, too small
    ],
  })
  assert.deepEqual(l.windows.map((w) => w.id), ['a', 'e'])
  assert.deepEqual([l.windows[1].w, l.windows[1].h], [WINDOW_SPECS.meter.min.w, WINDOW_SPECS.meter.min.h])
  noOverlaps(l)
})
