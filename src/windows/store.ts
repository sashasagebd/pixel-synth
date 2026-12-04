/**
 * Window layout state and the operations on it. Pure functions: each takes a
 * layout and returns a new one (or the same one if the action isn't allowed).
 *
 * A window lives in one area: the free-placement grid, one of the edge
 * panels (left, right, bottom), or parked in the dock. Every window keeps its
 * last grid rect, so it returns at the same size when taken off a panel.
 */

import { CELL, clampRect, findFreeSpot, floatUp, resolveOverlaps, type Rect } from './layout.ts'
import { MAX_OPEN_WINDOWS, WINDOW_SPECS, type WindowType } from './types.ts'

export type PanelSide = 'left' | 'right' | 'bottom'
export const PANEL_SIDES: readonly PanelSide[] = ['left', 'right', 'bottom']
export type Area = 'grid' | 'parked' | PanelSide

export type Win = Rect & {
  id: string
  type: WindowType
  trackId?: string // set on track windows once tracks exist (Milestone 3+)
  area: Area
  order: number // position within a panel; 0 elsewhere
}

export type Layout = {
  version: 2
  windows: Win[]
  dockCollapsed: boolean
  /** Panel thickness in cells: width for side panels, height for the bottom one. 0 = not set yet. */
  panels: Record<PanelSide, number>
}

export type Refusal = 'already-open' | 'limit'

export const REFUSAL_TEXT: Record<Refusal, string> = {
  'already-open': 'Already open',
  limit: `Limit of ${MAX_OPEN_WINDOWS} open windows`,
}

export const newId = () => crypto.randomUUID().slice(0, 8)

export const isPanel = (a: Area): a is PanelSide => a === 'left' || a === 'right' || a === 'bottom'

const openCount = (l: Layout) => l.windows.filter((w) => w.area !== 'parked').length

/** Size along the panel's thickness: width for side panels, height for the bottom one. */
const thicknessOf = (side: PanelSide, s: { w: number; h: number }) => (side === 'bottom' ? s.h : s.w)

export function panelWindows(l: Layout, side: PanelSide): Win[] {
  return l.windows.filter((w) => w.area === side).sort((a, b) => a.order - b.order)
}

/** Resolves grid overlaps and renumbers panel order. */
function tidy(l: Layout, windows: Win[], priority?: string): Layout {
  const grid = new Map(resolveOverlaps(windows.filter((w) => w.area === 'grid'), priority).map((w) => [w.id, w]))
  const order = new Map<string, number>()
  for (const side of PANEL_SIDES) {
    windows
      .filter((w) => w.area === side)
      .sort((a, b) => a.order - b.order)
      .forEach((w, i) => order.set(w.id, i))
  }
  const next = windows.map((w) => ({ ...(grid.get(w.id) ?? w), order: order.get(w.id) ?? 0 }))
  return { ...l, windows: next }
}

/** Track windows remember which track they show; other windows don't have one. */
const withTrack = (type: WindowType, trackId?: string) => (WINDOW_SPECS[type].multi && trackId ? { trackId } : {})

/** Points a track window at another track. */
export function setWindowTrack(l: Layout, id: string, trackId: string): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win || !WINDOW_SPECS[win.type].multi || win.trackId === trackId) return l
  return { ...l, windows: l.windows.map((w) => (w.id === id ? { ...w, trackId } : w)) }
}

/**
 * Undo / redo shows where it changed something (Milestone 14): if no open
 * window of `type` shows `trackId`, one switches to it: `preferId` (the one
 * used last) if it's open, otherwise the first. Parked windows don't count;
 * no window is opened. `shows` gives the track a window displays.
 */
export function showTrack(l: Layout, type: WindowType, trackId: string, shows: (w: Win) => string | undefined, preferId?: string): Layout {
  const open = l.windows.filter((w) => w.type === type && w.area !== 'parked')
  if (open.length === 0 || open.some((w) => shows(w) === trackId)) return l
  const win = open.find((w) => w.id === preferId) ?? open[0]
  return setWindowTrack(l, win.id, trackId)
}

/**
 * Track windows whose track no longer exists switch to `fallback` (or close
 * if there is none). Returns the same layout if nothing changed.
 */
export function retargetWindows(l: Layout, trackIds: readonly string[], fallback: string | undefined): Layout {
  const known = new Set(trackIds)
  const stale = l.windows.filter((w) => WINDOW_SPECS[w.type].multi && w.trackId !== undefined && !known.has(w.trackId))
  if (stale.length === 0) return l
  if (!fallback) return stale.reduce(closeWindow, l)
  return { ...l, windows: l.windows.map((w) => (stale.includes(w) ? { ...w, trackId: fallback } : w)) }
}

/**
 * TIDY UP: grid windows float straight up, keeping their x and order.
 * Panels and parked windows don't change. Returns the same layout if
 * nothing would move.
 */
export function tidyUp(l: Layout): Layout {
  const moved = new Map(floatUp(l.windows.filter((w) => w.area === 'grid')).map((w) => [w.id, w]))
  if (l.windows.every((w) => (moved.get(w.id)?.y ?? w.y) === w.y)) return l
  return { ...l, windows: l.windows.map((w) => moved.get(w.id) ?? w) }
}

export function canOpen(l: Layout, type: WindowType): Refusal | null {
  if (!WINDOW_SPECS[type].multi && l.windows.some((w) => w.type === type)) return 'already-open'
  if (openCount(l) >= MAX_OPEN_WINDOWS) return 'limit'
  return null
}

// Mixer widths in px (see mixer.css): a strip and the gap after it, the
// master strip with its margin, and the window's frame plus room for a
// vertical scrollbar.
const MIX_STRIP_PX = 116
const MIX_MASTER_PX = 88
const MIX_FRAME_PX = 36

/**
 * The size a new window opens at. Most use their usual size; the Mixer is
 * just wide enough for its strips (up to its usual width, then it scrolls).
 */
export function openSize(type: WindowType, trackCount: number): { w: number; h: number } {
  const spec = WINDOW_SPECS[type]
  if (type !== 'mixer') return spec.size
  const w = Math.ceil((trackCount * MIX_STRIP_PX + MIX_MASTER_PX + MIX_FRAME_PX) / CELL)
  return { w: Math.max(spec.min.w, Math.min(spec.size.w, w)), h: spec.size.h }
}

/** Where a window of this size lands when opened or restored by click. */
export function nextSpot(l: Layout, size: { w: number; h: number }, cols: number): { x: number; y: number } {
  return findFreeSpot(l.windows.filter((w) => w.area === 'grid'), size.w, size.h, cols)
}

export function openWindow(
  l: Layout,
  type: WindowType,
  at: { x: number; y: number },
  cols: number,
  id = newId(),
  trackId?: string,
  size = WINDOW_SPECS[type].size,
): Layout {
  if (canOpen(l, type)) return l
  const spec = WINDOW_SPECS[type]
  const win: Win = { id, type, area: 'grid', order: 0, ...clampRect({ ...at, ...size }, cols, spec.min), ...withTrack(type, trackId) }
  return tidy(l, [...l.windows, win], id)
}

/** Opens a new window straight into a panel, before the window at `index`. */
export function openInPanel(l: Layout, type: WindowType, side: PanelSide, index: number, id = newId(), trackId?: string): Layout {
  if (canOpen(l, type)) return l
  const win: Win = { id, type, area: 'parked', order: 0, x: 0, y: 0, ...WINDOW_SPECS[type].size, ...withTrack(type, trackId) }
  return dockWindow({ ...l, windows: [...l.windows, win] }, id, side, index, true)
}

/** Moves a window onto the grid (from the grid, a panel, or the dock). */
export function moveWindow(l: Layout, id: string, at: { x: number; y: number }, cols: number): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win) return l
  if (win.area === 'parked' && openCount(l) >= MAX_OPEN_WINDOWS) return l
  const rect = clampRect({ ...win, ...at }, cols, WINDOW_SPECS[win.type].min)
  return tidy(l, l.windows.map((w) => (w.id === id ? { ...w, ...rect, area: 'grid' as const } : w)), id)
}

/** Puts a window into an edge panel, before the window currently at `index`. */
export function dockWindow(l: Layout, id: string, side: PanelSide, index: number, skipLimit = false): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win) return l
  if (!skipLimit && win.area === 'parked' && openCount(l) >= MAX_OPEN_WINDOWS) return l

  const others = panelWindows(l, side).filter((w) => w.id !== id)
  const orderOf = new Map(others.map((w, i) => [w.id, i]))
  const windows = l.windows.map((w) => {
    if (w.id === id) return { ...w, area: side, order: Math.max(0, Math.min(index, others.length)) - 0.5 }
    return orderOf.has(w.id) ? { ...w, order: orderOf.get(w.id)! } : w
  })

  // A panel is at least as thick as its thickest minimum, and starts at the
  // first window's usual size.
  const members = [...others, win]
  const min = Math.max(...members.map((w) => thicknessOf(side, WINDOW_SPECS[w.type].min)))
  const start = l.panels[side] || thicknessOf(side, WINDOW_SPECS[win.type].size)
  return tidy({ ...l, panels: { ...l.panels, [side]: Math.max(min, start) } }, windows)
}

export function resizeWindow(l: Layout, id: string, size: { w: number; h: number }, cols: number): Layout {
  const win = l.windows.find((w) => w.id === id)
  if (!win || win.area !== 'grid') return l
  const rect = clampRect({ ...win, ...size }, cols, WINDOW_SPECS[win.type].min)
  return tidy(l, l.windows.map((w) => (w.id === id ? { ...w, ...rect } : w)), id)
}

export function resizePanel(l: Layout, side: PanelSide, thickness: number, max: number): Layout {
  const members = panelWindows(l, side)
  const min = Math.max(1, ...members.map((w) => thicknessOf(side, WINDOW_SPECS[w.type].min)))
  const t = Math.max(min, Math.min(thickness, Math.max(min, max)))
  return t === l.panels[side] ? l : { ...l, panels: { ...l.panels, [side]: t } }
}

export function parkWindow(l: Layout, id: string): Layout {
  return tidy(l, l.windows.map((w) => (w.id === id ? { ...w, area: 'parked' as const } : w)))
}

export function closeWindow(l: Layout, idOrWin: string | Win): Layout {
  const id = typeof idOrWin === 'string' ? idOrWin : idOrWin.id
  return tidy(l, l.windows.filter((w) => w.id !== id))
}

/**
 * Pulls grid windows back inside the columns, e.g. after the browser window
 * gets narrower. Returns the same layout if nothing had to move.
 */
export function fitToColumns(l: Layout, cols: number): Layout {
  let changed = false
  const windows = l.windows.map((w) => {
    if (w.area !== 'grid') return w
    const rect = clampRect(w, cols, WINDOW_SPECS[w.type].min)
    if (rect.x === w.x && rect.w === w.w) return w
    changed = true
    return { ...w, ...rect }
  })
  return changed ? tidy(l, windows) : l
}

export function defaultLayout(): Layout {
  const at = (type: WindowType, x: number, y: number, area: Area = 'grid'): Win => ({
    id: newId(),
    type,
    x,
    y,
    ...WINDOW_SPECS[type].size,
    area,
    order: 0,
  })
  const seq = WINDOW_SPECS.sequencer.size
  const kb = WINDOW_SPECS.keyboard.size
  return {
    version: 2,
    dockCollapsed: false,
    panels: { left: 0, right: 0, bottom: 0 },
    windows: [
      at('sequencer', 0, 0),
      at('meter', seq.w, 0),
      at('keyboard', 0, seq.h),
      at('midi', kb.w, seq.h),
      at('tracks', 0, 0, 'parked'),
      at('settings', 0, 0, 'parked'),
    ],
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const AREAS: readonly Area[] = ['grid', 'parked', ...PANEL_SIDES]

/**
 * Validates a saved layout (current or version 1). Drops anything unknown or
 * malformed, enforces single-instance types and the open-window limit, and
 * resolves overlaps. Falls back to the default layout if nothing usable is left.
 */
export function parseLayout(raw: unknown): Layout {
  if (typeof raw !== 'object' || raw === null) return defaultLayout()
  const r = raw as {
    version?: unknown
    windows?: unknown
    dockCollapsed?: unknown
    panels?: Partial<Record<PanelSide, unknown>>
  }
  if ((r.version !== 1 && r.version !== 2) || !Array.isArray(r.windows)) return defaultLayout()

  const windows: Win[] = []
  const seenSingle = new Set<WindowType>()
  let open = 0
  for (const w of r.windows as Partial<Win & { parked: boolean }>[]) {
    if (!w || typeof w.id !== 'string' || !w.type || !(w.type in WINDOW_SPECS)) continue
    if (![w.x, w.y, w.w, w.h].every(isNum)) continue
    const spec = WINDOW_SPECS[w.type]
    if (!spec.multi) {
      if (seenSingle.has(w.type)) continue
      seenSingle.add(w.type)
    }
    // Version 1 had `parked: boolean` instead of `area`.
    let area: Area = r.version === 1 ? (w.parked ? 'parked' : 'grid') : AREAS.includes(w.area!) ? w.area! : 'grid'
    if (area !== 'parked' && open >= MAX_OPEN_WINDOWS) area = 'parked'
    if (area !== 'parked') open++
    windows.push({
      id: w.id,
      type: w.type,
      area,
      order: isNum(w.order) ? w.order : 0,
      x: Math.max(0, Math.round(w.x!)),
      y: Math.max(0, Math.round(w.y!)),
      w: Math.max(spec.min.w, Math.round(w.w!)),
      h: Math.max(spec.min.h, Math.round(w.h!)),
      ...(w.trackId ? { trackId: w.trackId } : {}),
    })
  }
  if (windows.length === 0) return defaultLayout()

  const panels = { left: 0, right: 0, bottom: 0 }
  for (const side of PANEL_SIDES) {
    const t = r.panels?.[side]
    if (isNum(t) && t > 0) panels[side] = Math.round(t)
  }
  let l = tidy({ version: 2, dockCollapsed: r.dockCollapsed === true, panels, windows }, windows)
  // Re-dock each panel's first window so the thickness minimums hold.
  for (const side of PANEL_SIDES) {
    const first = panelWindows(l, side)[0]
    if (first) l = dockWindow(l, first.id, side, 0, true)
  }
  return l
}
