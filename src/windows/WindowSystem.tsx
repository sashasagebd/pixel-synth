/**
 * Dock + tiling workspace. Handles dragging windows around the grid, between
 * grid and dock, opening new ones from the dock, and resizing. Layout logic
 * lives in store.ts; this file maps pointers to grid cells.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { onFrame } from '../ui/frameLoop'
import { WindowBody } from './bodies'
import { CELL, bottom } from './layout'
import {
  canOpen,
  closeWindow,
  fitToColumns,
  type Layout,
  moveWindow,
  newId,
  nextSpot,
  openWindow,
  parkWindow,
  parseLayout,
  REFUSAL_TEXT,
  resizeWindow,
} from './store'
import { WINDOW_SPECS, WINDOW_TYPES, type WindowType } from './types'
import { Window } from './Window'
import './windows.css'

const STORAGE_KEY = 'px-layout'
const PREVIEW_ID = '__preview'
const DRAG_THRESHOLD = 4 // px before a press becomes a drag
const EDGE_SCROLL = 32 // px from the workspace edge where auto-scroll starts
const EXTRA_ROWS = 24 // empty rows below the last window, to drop into

type Action =
  | { kind: 'move'; id: string; offX: number; offY: number } // offset of the pointer inside the window
  | { kind: 'new'; type: WindowType }
  | { kind: 'resize'; id: string; w0: number; h0: number }

type Drag = { action: Action; startX: number; startY: number; x: number; y: number; active: boolean }

type Preview = {
  layout: Layout
  activeId?: string
  parkHint?: boolean
  ghost?: { x: number; y: number; label: string }
}

function loadLayout(): Layout {
  try {
    return parseLayout(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return parseLayout(null)
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const within = (r: DOMRect, x: number, y: number) => x >= r.left && x < r.right && y >= r.top && y < r.bottom

export function WindowSystem() {
  const [layout, setLayout] = useState(loadLayout)
  const [preview, setPreview] = useState<Preview | null>(null)
  const layoutRef = useRef(layout)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLElement>(null)
  const suppressClickUntil = useRef(0)

  const commit = (next: Layout) => {
    layoutRef.current = next
    setLayout(next)
  }

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
  }, [layout])

  /** Columns that fit in the workspace's visible width (excludes padding and scrollbar). */
  const cols = () => {
    const ws = workspaceRef.current
    if (!ws) return 1
    const css = getComputedStyle(ws)
    const inner = ws.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
    return Math.max(1, Math.floor(inner / CELL))
  }

  // Keep windows inside the workspace when it gets narrower (and fix saved
  // layouts from a wider screen).
  useEffect(() => {
    const ws = workspaceRef.current
    if (!ws) return
    const ro = new ResizeObserver(() => {
      const next = fitToColumns(layoutRef.current, cols())
      if (next !== layoutRef.current) commit(next)
    })
    ro.observe(ws)
    return () => ro.disconnect()
    // Mount-only: reads current state through refs.
  }, [])

  /** Works out what the layout would be if the drag ended now. */
  const resolve = (d: Drag, final: boolean): Preview => {
    const l = layoutRef.current
    const ws = workspaceRef.current!
    const wsRect = ws.getBoundingClientRect()
    const overDock = within(dockRef.current!.getBoundingClientRect(), d.x, d.y)
    // Anywhere but the dock, the window follows the pointer, held inside the
    // workspace's edges (e.g. over the header it sticks to the top row).
    const px = clamp(d.x, wsRect.left, wsRect.right)
    const py = clamp(d.y, wsRect.top, wsRect.bottom)
    const cellAt = (offX: number, offY: number) => ({
      x: Math.round((px - wsRect.left + ws.scrollLeft - offX) / CELL),
      y: Math.round((py - wsRect.top + ws.scrollTop - offY) / CELL),
    })
    const a = d.action

    if (a.kind === 'resize') {
      const size = {
        w: a.w0 + Math.round((d.x - d.startX) / CELL),
        h: a.h0 + Math.round((d.y - d.startY) / CELL),
      }
      return { layout: resizeWindow(l, a.id, size, cols()), activeId: a.id }
    }

    const type = a.kind === 'new' ? a.type : l.windows.find((w) => w.id === a.id)?.type
    if (!type) return { layout: l }
    const ghost = { x: d.x, y: d.y, label: WINDOW_SPECS[type].tag }

    if (a.kind === 'move') {
      const win = l.windows.find((w) => w.id === a.id)!
      if (overDock) return win.parked ? { layout: l, ghost } : { layout: parkWindow(l, a.id), parkHint: true, ghost }
      const next = moveWindow(l, a.id, cellAt(a.offX, a.offY), cols())
      return next === l ? { layout: l, ghost: { ...ghost, label: `${ghost.label}: ${REFUSAL_TEXT['grid-full']}` } } : { layout: next, activeId: a.id }
    }

    // New window from the dock: the pointer holds it by the title bar.
    if (overDock) return { layout: l, ghost }
    const id = final ? newId() : PREVIEW_ID
    const next = openWindow(l, type, cellAt(CELL * 2, CELL), cols(), id)
    return next === l ? { layout: l, ghost } : { layout: next, activeId: id }
  }

  /** Scrolls the workspace while a drag is held near its edges. */
  const autoScroll = (d: Drag) => () => {
    const ws = workspaceRef.current
    if (!ws) return
    const r = ws.getBoundingClientRect()
    if (within(dockRef.current!.getBoundingClientRect(), d.x, d.y)) return
    const dx = d.x < r.left + EDGE_SCROLL ? -1 : d.x > r.right - EDGE_SCROLL ? 1 : 0
    const dy = d.y < r.top + EDGE_SCROLL ? -1 : d.y > r.bottom - EDGE_SCROLL ? 1 : 0
    if (dx === 0 && dy === 0) return
    const before = [ws.scrollLeft, ws.scrollTop]
    ws.scrollBy(dx * CELL, dy * CELL)
    if (ws.scrollLeft !== before[0] || ws.scrollTop !== before[1]) setPreview(resolve(d, false))
  }

  const begin = (e: ReactPointerEvent, action: Action) => {
    if (e.button !== 0) return
    e.preventDefault()
    const d: Drag = { action, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false }
    let stopScroll = () => {}

    const end = () => {
      stopScroll()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey)
      setPreview(null)
    }
    const onMove = (ev: PointerEvent) => {
      d.x = ev.clientX
      d.y = ev.clientY
      if (!d.active && Math.hypot(d.x - d.startX, d.y - d.startY) < DRAG_THRESHOLD) return
      if (!d.active) {
        d.active = true
        stopScroll = onFrame(autoScroll(d))
      }
      setPreview(resolve(d, false))
    }
    const onUp = () => {
      if (d.active) {
        commit(resolve(d, true).layout)
        suppressClickUntil.current = performance.now() + 100
      }
      end()
    }
    const onCancel = () => end()
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && end()

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey)
  }

  const clicked = () => performance.now() > suppressClickUntil.current

  const view = preview?.layout ?? layout
  const grid = view.windows.filter((w) => !w.parked)
  const parked = layout.windows.filter((w) => w.parked)
  const contentW = Math.max(...grid.map((w) => w.x + w.w), 0) * CELL
  const contentH = (bottom(grid) + EXTRA_ROWS) * CELL
  const collapsed = layout.dockCollapsed

  return (
    <div className="ws-root">
      <nav ref={dockRef} className={`dock${collapsed ? ' collapsed' : ''}${preview?.parkHint ? ' park-hint' : ''}`}>
        <button
          className="dock-toggle"
          aria-label={collapsed ? 'Expand dock' : 'Collapse dock'}
          onClick={() => commit({ ...layout, dockCollapsed: !collapsed })}
        >
          {collapsed ? '>>' : '<< DOCK'}
        </button>
        {!collapsed && (
          <>
            <h2>OPEN</h2>
            {WINDOW_TYPES.map((type) => {
              const refusal = canOpen(layout, type)
              const spec = WINDOW_SPECS[type]
              return (
                <button
                  key={type}
                  className="dock-item"
                  aria-disabled={refusal !== null}
                  title={refusal ? `${spec.title}: ${REFUSAL_TEXT[refusal]}` : `Drag or click to open ${spec.title}`}
                  onPointerDown={(e) => !refusal && begin(e, { kind: 'new', type })}
                  onClick={() => !refusal && clicked() && commit(openWindow(layout, type, nextSpot(layout), cols()))}
                >
                  <span className="dock-tag">{spec.tag}</span>
                  <span className="dock-label">{spec.title}</span>
                </button>
              )
            })}

            <h2>PARKED</h2>
            {parked.map((w) => {
              const spec = WINDOW_SPECS[w.type]
              return (
                <button
                  key={w.id}
                  className="dock-item"
                  title={`Drag or click to restore ${spec.title}`}
                  onPointerDown={(e) => begin(e, { kind: 'move', id: w.id, offX: CELL * 2, offY: CELL })}
                  onClick={() => clicked() && commit(moveWindow(layout, w.id, nextSpot(layout), cols()))}
                >
                  <span className="dock-tag">{spec.tag}</span>
                  <span className="dock-label">{spec.title}</span>
                </button>
              )
            })}
            {parked.length === 0 && <p className="dock-hint">Drag a window here to park it.</p>}
          </>
        )}
      </nav>

      <div ref={workspaceRef} className="workspace">
        <div className="workspace-canvas" style={{ width: contentW, height: contentH }}>
          {grid.map((w) =>
            w.id === PREVIEW_ID ? (
              <Window key={w.id} win={w} active placeholder />
            ) : (
              <Window
                key={w.id}
                win={w}
                active={preview?.activeId === w.id}
                onDragStart={(e) => {
                  const r = e.currentTarget.parentElement!.getBoundingClientRect()
                  begin(e, { kind: 'move', id: w.id, offX: e.clientX - r.left, offY: e.clientY - r.top })
                }}
                onResizeStart={(e) => begin(e, { kind: 'resize', id: w.id, w0: w.w, h0: w.h })}
                onPark={() => commit(parkWindow(layout, w.id))}
                onClose={() => commit(closeWindow(layout, w.id))}
              >
                <WindowBody type={w.type} />
              </Window>
            ),
          )}
        </div>
      </div>

      {preview?.ghost && (
        <div className="drag-ghost" style={{ left: preview.ghost.x + 12, top: preview.ghost.y + 12 }}>
          {preview.ghost.label}
        </div>
      )}
    </div>
  )
}
