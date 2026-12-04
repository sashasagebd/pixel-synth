import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampRect, collides, findFreeSpot, floatUp, resolveOverlaps } from '../src/windows/layout.ts'
import {
  canOpen,
  closeWindow,
  defaultLayout,
  dockWindow,
  fitToColumns,
  type Layout,
  moveWindow,
  nextSpot,
  openInPanel,
  openWindow,
  panelWindows,
  parkWindow,
  parseLayout,
  resizePanel,
  resizeWindow,
  retargetWindows,
  setWindowTrack,
  showTrack,
  openSize,
  tidyUp,
  type Win,
} from '../src/windows/store.ts'
import { MAX_OPEN_WINDOWS, WINDOW_SPECS } from '../src/windows/types.ts'

const r = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h })
const pos = (items: { id: string; x: number; y: number }[]) =>
  Object.fromEntries(items.map((i) => [i.id, [i.x, i.y]]))

function noOverlaps(l: Layout) {
  const grid = l.windows.filter((w) => w.area === 'grid')
  for (const a of grid) for (const b of grid) if (a !== b) assert.ok(!collides(a, b), `${a.type} overlaps ${b.type}`)
}

// --- Grid geometry: free placement ---

test('windows stay where they are; gaps are allowed', () => {
  const out = resolveOverlaps([r('a', 0, 5, 10, 4), r('b', 50, 40, 10, 4)])
  assert.deepEqual(pos(out), { a: [0, 5], b: [50, 40] })
})

test('overlaps are pushed down, and only as far as needed', () => {
  const out = resolveOverlaps([r('a', 0, 0, 10, 4), r('b', 0, 2, 10, 4), r('c', 30, 2, 5, 5)])
  assert.deepEqual(pos(out), { a: [0, 0], b: [0, 4], c: [30, 2] })
})

test('a dragged window overlapping another always wins (no flip-flop)', () => {
  for (let y = 0; y < 22; y++) {
    const out = resolveOverlaps([r('a', 0, 0, 30, 22), r('b', 5, y, 20, 10)], 'b')
    assert.deepEqual(pos(out), { a: [0, y + 10], b: [5, y] }, `dragged to y=${y}`)
  }
})

test('pushes cascade: a pushed window pushes the next one', () => {
  const out = resolveOverlaps([r('drag', 0, 0, 10, 5), r('a', 0, 2, 10, 5), r('b', 0, 8, 10, 5)], 'drag')
  assert.deepEqual(pos(out), { drag: [0, 0], a: [0, 5], b: [0, 10] })
})

// --- TIDY UP ---

test('floatUp slides each window straight up, keeping x', () => {
  const out = floatUp([r('a', 0, 6, 10, 4), r('b', 20, 30, 10, 4), r('c', 0, 20, 10, 4)])
  assert.deepEqual(pos(out), { a: [0, 0], b: [20, 0], c: [0, 4] })
})

test('floatUp stops at the first window above, never jumping past it', () => {
  // c sits under b. Above b there's a 2-row gap c would fit in, but c only slides up to b.
  const out = floatUp([r('a', 0, 0, 4, 2), r('b', 0, 10, 20, 5), r('c', 6, 30, 6, 2)])
  assert.deepEqual(pos(out), { a: [0, 0], b: [0, 2], c: [6, 7] })
})

test('floatUp keeps vertical order within a column and leaves no overlaps', () => {
  const items = [r('a', 0, 3, 12, 6), r('b', 8, 15, 12, 6), r('c', 2, 40, 6, 3), r('d', 30, 12, 8, 8), r('e', 16, 50, 20, 4)]
  const out = floatUp(items)
  for (const a of out) for (const b of out) if (a !== b) assert.ok(!collides(a, b), `${a.id} overlaps ${b.id}`)
  for (const [i, o] of out.entries()) {
    assert.equal(o.x, items[i].x)
    assert.ok(o.y <= items[i].y, `${o.id} moved down`)
  }
  const y = Object.fromEntries(out.map((o) => [o.id, o.y]))
  assert.ok(y.a < y.b && y.b < y.e, 'order kept where windows share columns')
})

test('floatUp leaves a window already at the top in place', () => {
  assert.deepEqual(pos(floatUp([r('a', 5, 0, 10, 4), r('b', 5, 4, 10, 4)])), { a: [5, 0], b: [5, 4] })
})

const layoutOf = (windows: Partial<Win>[]): Layout => ({
  version: 2,
  dockCollapsed: false,
  panels: { left: 30, right: 0, bottom: 0 },
  windows: windows.map((w, i) => ({ id: `w${i}`, type: 'sequencer', area: 'grid', order: 0, x: 0, y: 0, w: 10, h: 5, ...w }) as Win),
})

test('tidyUp moves grid windows only; panels and parked windows are untouched', () => {
  const l = layoutOf([
    { x: 0, y: 12 },
    { x: 40, y: 3 },
    { type: 'tracks', area: 'left', x: 0, y: 50 },
    { type: 'settings', area: 'parked', x: 0, y: 70 },
  ])
  const out = tidyUp(l)
  assert.deepEqual(pos(out.windows), { w0: [0, 0], w1: [40, 0], w2: [0, 50], w3: [0, 70] })
  assert.deepEqual(out.windows.map((w) => w.area), ['grid', 'grid', 'left', 'parked'])
  noOverlaps(out)
})

test('tidyUp returns the same layout when nothing would move', () => {
  const l = layoutOf([{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 20, y: 0 }, { type: 'settings', area: 'parked', y: 40 }])
  assert.equal(tidyUp(l), l)
  const once = tidyUp(layoutOf([{ x: 0, y: 9 }, { x: 0, y: 30 }]))
  assert.equal(tidyUp(once), once, 'tidying twice changes nothing more')
})

test('findFreeSpot fills the first gap that fits', () => {
  const rects = [r('a', 0, 0, 10, 10), r('b', 20, 0, 10, 10)]
  assert.deepEqual(findFreeSpot(rects, 10, 5, 40), { x: 10, y: 0 })
  assert.deepEqual(findFreeSpot(rects, 15, 5, 30), { x: 0, y: 10 })
})

test('clampRect enforces min size and keeps windows inside the columns', () => {
  assert.deepEqual(clampRect({ x: 95, y: -3, w: 20, h: 2 }, 100, { w: 10, h: 8 }), { x: 80, y: 0, w: 20, h: 8 })
  assert.deepEqual(clampRect({ x: 0, y: 0, w: 500, h: 10 }, 100, { w: 10, h: 8 }), { x: 0, y: 0, w: 100, h: 10 })
})

// --- Layout operations ---

const COLS = 140
const byType = (l: Layout, t: Win['type']) => l.windows.find((w) => w.type === t)!

test('default layout has no overlaps and parks settings', () => {
  const l = defaultLayout()
  noOverlaps(l)
  assert.equal(byType(l, 'settings').area, 'parked')
})

test('single-instance types cannot be opened twice (parked counts as open)', () => {
  const l = defaultLayout()
  assert.equal(canOpen(l, 'keyboard'), 'already-open')
  assert.equal(openWindow(l, 'keyboard', { x: 0, y: 0 }, COLS), l)
  assert.equal(canOpen(l, 'settings'), 'already-open')
})

test('a window can sit in the lower right and stays there', () => {
  const l = defaultLayout()
  const moved = moveWindow(l, byType(l, 'settings').id, { x: COLS - 52, y: 60 }, COLS)
  assert.deepEqual([byType(moved, 'settings').x, byType(moved, 'settings').y], [COLS - 52, 60])
  // Parking something else doesn't pull it up.
  const after = parkWindow(moved, byType(moved, 'keyboard').id)
  assert.equal(byType(after, 'settings').y, 60)
})

test('moving a window onto another pushes the other one down', () => {
  const l = defaultLayout()
  const moved = moveWindow(l, byType(l, 'midi').id, { x: 0, y: 0 }, COLS)
  noOverlaps(moved)
  assert.equal(byType(moved, 'midi').y, 0)
  assert.ok(byType(moved, 'keyboard').y >= WINDOW_SPECS.midi.size.h)
})

test('closing a window frees its type; reopening by click finds a free spot', () => {
  const l = defaultLayout()
  const closed = closeWindow(l, byType(l, 'keyboard').id)
  assert.equal(canOpen(closed, 'keyboard'), null)
  const spot = nextSpot(closed, WINDOW_SPECS.keyboard.size, COLS)
  const reopened = openWindow(closed, 'keyboard', spot, COLS)
  noOverlaps(reopened)
})

test('resizing respects the minimum size and pushes neighbours', () => {
  const l = defaultLayout()
  const kb = byType(l, 'keyboard')
  const tiny = resizeWindow(l, kb.id, { w: 1, h: 1 }, COLS)
  assert.deepEqual([byType(tiny, 'keyboard').w, byType(tiny, 'keyboard').h], [WINDOW_SPECS.keyboard.min.w, WINDOW_SPECS.keyboard.min.h])
  // The sequencer sits above the keyboard: making it taller pushes the keyboard down.
  const seq = byType(l, 'sequencer')
  const tall = resizeWindow(l, seq.id, { w: seq.w, h: seq.h + 20 }, COLS)
  noOverlaps(tall)
  assert.equal(byType(tall, 'keyboard').y, seq.h + 20)
})

test('fitting to fewer columns pulls windows back inside, without overlaps', () => {
  const l = defaultLayout()
  const narrow = fitToColumns(l, 80)
  for (const w of narrow.windows.filter((w) => w.area === 'grid')) assert.ok(w.x + w.w <= 80, `${w.type} past the edge`)
  noOverlaps(narrow)
  assert.equal(fitToColumns(l, 200), l)
})

// --- Edge panels ---

test('docking a window into a panel sets its thickness from the window', () => {
  const l = defaultLayout()
  const docked = dockWindow(l, byType(l, 'keyboard').id, 'bottom', 0)
  assert.equal(byType(docked, 'keyboard').area, 'bottom')
  assert.equal(docked.panels.bottom, WINDOW_SPECS.keyboard.size.h)
})

test('panels hold several windows in order, and insert at a position', () => {
  let l = defaultLayout()
  l = dockWindow(l, byType(l, 'meter').id, 'right', 0)
  l = dockWindow(l, byType(l, 'settings').id, 'right', 1) // below meter; also unparks it
  l = dockWindow(l, byType(l, 'midi').id, 'right', 1) // between them
  assert.deepEqual(panelWindows(l, 'right').map((w) => w.type), ['meter', 'midi', 'settings'])
  // Panel is at least as wide as its widest minimum (settings).
  assert.ok(l.panels.right >= WINDOW_SPECS.settings.min.w)
})

test('reordering within a panel', () => {
  let l = defaultLayout()
  l = dockWindow(l, byType(l, 'meter').id, 'right', 0)
  l = dockWindow(l, byType(l, 'midi').id, 'right', 1)
  l = dockWindow(l, byType(l, 'midi').id, 'right', 0)
  assert.deepEqual(panelWindows(l, 'right').map((w) => w.type), ['midi', 'meter'])
})

test('a window taken off a panel returns to the grid at its old size', () => {
  const l = defaultLayout()
  const kb = byType(l, 'keyboard')
  const docked = dockWindow(l, kb.id, 'left', 0)
  const back = moveWindow(docked, kb.id, { x: 10, y: 50 }, COLS)
  const w = byType(back, 'keyboard')
  assert.deepEqual([w.area, w.x, w.y, w.w, w.h], ['grid', 10, 50, kb.w, kb.h])
})

test('opening a new window straight into a panel', () => {
  const start = defaultLayout()
  const l = closeWindow(start, byType(start, 'settings').id)
  const opened = openInPanel(l, 'settings', 'right', 0)
  assert.equal(byType(opened, 'settings').area, 'right')
})

test('panel resizing respects its windows minimums', () => {
  let l = defaultLayout()
  l = dockWindow(l, byType(l, 'keyboard').id, 'bottom', 0)
  assert.equal(resizePanel(l, 'bottom', 2, 100).panels.bottom, WINDOW_SPECS.keyboard.min.h)
  assert.equal(resizePanel(l, 'bottom', 500, 40).panels.bottom, 40)
})

test('the open-window limit covers grid and panels, and blocks unparking', () => {
  const full: Layout = {
    version: 2,
    dockCollapsed: false,
    panels: { left: 0, right: 0, bottom: 0 },
    windows: [
      ...Array.from({ length: MAX_OPEN_WINDOWS }, (_, i): Win => ({
        id: `k${i}`, type: 'keyboard', area: i % 2 ? 'grid' : 'bottom', order: i, x: 0, y: i * 20, w: 30, h: 20,
      })),
      { id: 's', type: 'settings', area: 'parked', order: 0, x: 0, y: 0, w: 52, h: 44 },
    ],
  }
  assert.equal(moveWindow(full, 's', { x: 0, y: 0 }, COLS), full)
  assert.equal(dockWindow(full, 's', 'right', 0), full)
})

// --- Loading saved layouts ---

test('a saved layout round-trips, panels included', () => {
  let l = defaultLayout()
  l = dockWindow(l, byType(l, 'keyboard').id, 'bottom', 0)
  l = moveWindow(l, byType(l, 'meter').id, { x: 3, y: 9 }, COLS)
  assert.deepEqual(parseLayout(JSON.parse(JSON.stringify(l))), l)
})

test('version 1 layouts are migrated', () => {
  const l = parseLayout({
    version: 1,
    windows: [
      { id: 'a', type: 'keyboard', x: 0, y: 0, w: 72, h: 22, parked: false },
      { id: 's', type: 'settings', x: 0, y: 0, w: 52, h: 44, parked: true },
    ],
  })
  assert.deepEqual(l.windows.map((w) => [w.id, w.area]), [['a', 'grid'], ['s', 'parked']])
})

test('bad saved data falls back to the default layout', () => {
  for (const bad of [null, 'x', { version: 3, windows: [] }, { version: 2, windows: [] }]) {
    assert.deepEqual(parseLayout(bad).windows.map((w) => w.type), defaultLayout().windows.map((w) => w.type))
  }
})

test('loading drops unknown types, duplicates and malformed entries, and fixes overlaps', () => {
  const l = parseLayout({
    version: 2,
    windows: [
      { id: 'a', type: 'keyboard', x: 0, y: 0, w: 72, h: 22, area: 'grid' },
      { id: 'b', type: 'keyboard', x: 0, y: 30, w: 72, h: 22, area: 'grid' }, // duplicate single type
      { id: 'c', type: 'oscilloscope', x: 0, y: 0, w: 10, h: 10, area: 'grid' }, // unknown
      { id: 'd', type: 'midi', x: 'nope', y: 0, w: 10, h: 10, area: 'grid' }, // malformed
      { id: 'e', type: 'meter', x: 0, y: 0, w: 1, h: 1, area: 'grid' }, // overlaps, too small
    ],
  })
  assert.deepEqual(l.windows.map((w) => w.id), ['a', 'e'])
  assert.deepEqual([l.windows[1].w, l.windows[1].h], [WINDOW_SPECS.meter.min.w, WINDOW_SPECS.meter.min.h])
  noOverlaps(l)
})

// --- Track windows ---

test('track windows can be opened more than once, each on its own track', () => {
  let l = defaultLayout()
  l = openWindow(l, 'sequencer', { x: 0, y: 80 }, COLS, 'a', 't1')
  l = openWindow(l, 'sequencer', { x: 0, y: 130 }, COLS, 'b', 't2')
  assert.deepEqual(l.windows.filter((w) => w.type === 'sequencer' && w.trackId).map((w) => w.trackId), ['t1', 't2'])
  // Non-track windows ignore a track id.
  const settingsClosed = closeWindow(l, l.windows.find((w) => w.type === 'settings')!.id)
  assert.equal(openWindow(settingsClosed, 'settings', { x: 0, y: 200 }, COLS, 's', 't1').windows.find((w) => w.id === 's')!.trackId, undefined)
})

test('switching and retargeting track windows', () => {
  let l = openWindow(defaultLayout(), 'sequencer', { x: 0, y: 80 }, COLS, 'a', 't1')
  l = setWindowTrack(l, 'a', 't2')
  assert.equal(l.windows.find((w) => w.id === 'a')!.trackId, 't2')
  assert.equal(retargetWindows(l, ['t2', 't3'], 't3'), l) // nothing stale
  const moved = retargetWindows(l, ['t3'], 't3')
  assert.equal(moved.windows.find((w) => w.id === 'a')!.trackId, 't3')
  assert.equal(retargetWindows(l, [], undefined).windows.some((w) => w.id === 'a'), false)
})

test('undo shows its track: the window used last switches, unless one already shows it', () => {
  // The default layout's sequencer shows the first track (no trackId yet).
  let l = openWindow(defaultLayout(), 'sequencer', { x: 0, y: 80 }, COLS, 'a', 't1')
  l = openWindow(l, 'sequencer', { x: 0, y: 120 }, COLS, 'b', 't2')
  const shows = (w: { trackId?: string }) => w.trackId ?? 't1'
  assert.equal(showTrack(l, 'sequencer', 't2', shows, 'a'), l, 'already shown')
  const s3 = showTrack(l, 'sequencer', 't3', shows, 'b')
  assert.equal(s3.windows.find((w) => w.id === 'b')!.trackId, 't3')
  assert.equal(s3.windows.find((w) => w.id === 'a')!.trackId, 't1')
  // Without a known last-used window, the first open one switches.
  const first = l.windows.find((w) => w.type === 'sequencer')!
  assert.equal(showTrack(l, 'sequencer', 't3', shows).windows.find((w) => w.id === first.id)!.trackId, 't3')
  // No open window of that type: nothing opens.
  assert.equal(showTrack(l, 'sound', 't3', shows), l)
})

test('a new Mixer opens just wide enough for its strips', () => {
  const one = openSize('mixer', 1)
  const four = openSize('mixer', 4)
  assert.equal(one.w, WINDOW_SPECS.mixer.min.w, 'one track: its minimum width')
  assert.ok(four.w > one.w && four.w < WINDOW_SPECS.mixer.size.w)
  assert.equal(openSize('mixer', 16).w, WINDOW_SPECS.mixer.size.w, 'many tracks: its usual width, then it scrolls')
  assert.deepEqual(openSize('keyboard', 3), WINDOW_SPECS.keyboard.size)
  const l = openWindow(defaultLayout(), 'mixer', { x: 0, y: 80 }, COLS, 'm', undefined, four)
  assert.equal(l.windows.find((w) => w.id === 'm')!.w, four.w)
})
