/**
 * Window layout state and the operations on it. Pure functions: each takes a
 * layout and returns a new one (or the same one if the action isn't allowed).
 */

import { bottom, clampRect, compact, type Rect } from './layout.ts'
import { MAX_GRID_WINDOWS, WINDOW_SPECS, type WindowType } from './types.ts'

export type Win = Rect & {
  id: string
  type: WindowType
  trackId?: string // set on track windows once tracks exist (Milestone 3+)
  parked: boolean
}

export type Layout = {
  version: 1
  windows: Win[]
  dockCollapsed: boolean
}

export type Refusal = 'already-open' | 'grid-full'

export const REFUSAL_TEXT: Record<Refusal, string> = {
  'already-open': 'Already open',
  'grid-full': `Limit of ${MAX_GRID_WINDOWS} windows on the grid`,
}

export const newId = () => crypto.randomUUID().slice(0, 8)

const gridCount = (l: Layout) => l.windows.filter((w) => !w.parked).length

/** Re-applies gravity to the windows on the grid. */
function settle(windows: Win[], priority?: string): Win[] {
  const settled = new Map(compact(windows.filter((w) => !w.parked), priority).map((w) => [w.id, w]))
  return windows.map((w) => settled.get(w.id) ?? w)
}

export function canOpen(l: Layout, type: WindowType): Refusal | null {
  if (!WINDOW_SPECS[type].multi && l.windows.some((w) => w.type === type)) return 'already-open'
  if (gridCount(l) >= MAX_GRID_WINDOWS) return 'grid-full'
  return null
}

/** Where a window lands when opened or restored by click: the first gap from the top. */
export function nextSpot(l: Layout): { x: number; y: number } {
  return { x: 0, y: bottom(l.windows.filter((w) => !w.parked)) }
}

export function openWindow(
  l: Layout,
  type: WindowType,
  at: { x: number; y: number },
  cols: number,
  id = newId(),
): Layout {
  if (canOpen(l, type)) return l
  const spec = WINDOW_SPECS[type]
  const rect = clampRect({ ...at, ...spec.size }, cols, spec.min)
  const win: Win = { id, type, parked: false, ...rect }
  return { ...l, windows: settle([...l.windows, win], id) }
}

export function moveWindow(l: Layout, id: string, at: { x: number; y: number }, cols: number): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win) return l
  if (win.parked && gridCount(l) >= MAX_GRID_WINDOWS) return l
  const rect = clampRect({ ...win, ...at }, cols, WINDOW_SPECS[win.type].min)
  const windows = l.windows.map((w) => (w.id === id ? { ...w, ...rect, parked: false } : w))
  return { ...l, windows: settle(windows, id) }
}

export function resizeWindow(l: Layout, id: string, size: { w: number; h: number }, cols: number): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win || win.parked) return l
  const rect = clampRect({ ...win, ...size }, cols, WINDOW_SPECS[win.type].min)
  const windows = l.windows.map((w) => (w.id === id ? { ...w, ...rect } : w))
  return { ...l, windows: settle(windows, id) }
}

export function parkWindow(l: Layout, id: string): Layout {
  const windows = l.windows.map((w) => (w.id === id ? { ...w, parked: true } : w))
  return { ...l, windows: settle(windows) }
}

export function closeWindow(l: Layout, id: string): Layout {
  return { ...l, windows: settle(l.windows.filter((w) => w.id !== id)) }
}

/**
 * Pulls windows back inside the grid's columns, e.g. after the browser window
 * gets narrower. Returns the same layout if nothing had to move.
 */
export function fitToColumns(l: Layout, cols: number): Layout {
  let changed = false
  const windows = l.windows.map((w) => {
    if (w.parked) return w
    const rect = clampRect(w, cols, WINDOW_SPECS[w.type].min)
    if (rect.x === w.x && rect.w === w.w) return w
    changed = true
    return { ...w, ...rect }
  })
  return changed ? { ...l, windows: settle(windows) } : l
}

export function defaultLayout(): Layout {
  const at = (type: WindowType, x: number, y: number, parked = false): Win => ({
    id: newId(),
    type,
    x,
    y,
    ...WINDOW_SPECS[type].size,
    parked,
  })
  return {
    version: 1,
    dockCollapsed: false,
    windows: [at('keyboard', 0, 0), at('meter', WINDOW_SPECS.keyboard.size.w, 0), at('midi', 0, WINDOW_SPECS.keyboard.size.h), at('settings', 0, 0, true)],
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Validates a saved layout. Drops anything unknown or malformed, enforces
 * single-instance types and the grid cap, and re-settles the grid.
 * Falls back to the default layout if nothing usable is left.
 */
export function parseLayout(raw: unknown): Layout {
  if (typeof raw !== 'object' || raw === null) return defaultLayout()
  const r = raw as Partial<Layout>
  if (r.version !== 1 || !Array.isArray(r.windows)) return defaultLayout()

  const windows: Win[] = []
  const seenSingle = new Set<WindowType>()
  let onGrid = 0
  for (const w of r.windows as Partial<Win>[]) {
    if (!w || typeof w.id !== 'string' || !w.type || !(w.type in WINDOW_SPECS)) continue
    if (![w.x, w.y, w.w, w.h].every(isNum)) continue
    const spec = WINDOW_SPECS[w.type]
    if (!spec.multi) {
      if (seenSingle.has(w.type)) continue
      seenSingle.add(w.type)
    }
    let parked = w.parked === true
    if (!parked && onGrid >= MAX_GRID_WINDOWS) parked = true
    if (!parked) onGrid++
    const rect = { x: Math.max(0, Math.round(w.x!)), y: Math.max(0, Math.round(w.y!)),
      w: Math.max(spec.min.w, Math.round(w.w!)), h: Math.max(spec.min.h, Math.round(w.h!)) }
    windows.push({ id: w.id, type: w.type, parked, ...rect, ...(w.trackId ? { trackId: w.trackId } : {}) })
  }
  if (windows.length === 0) return defaultLayout()
  return { version: 1, dockCollapsed: r.dockCollapsed === true, windows: settle(windows) }
}
