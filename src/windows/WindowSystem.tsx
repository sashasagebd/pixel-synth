/**
 * Dock + workspace (free-placement grid with edge panels). Maps pointer
 * gestures to layout operations: move, open from the dock, park, dock into
 * a panel, resize windows and panels. Layout logic lives in store.ts.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { projectStore, useProject } from '../state/projectStore'
import { setKeysTrack } from '../state/tracks'
import { type WindowActions, WindowActionsContext } from './actions'
import { onFrame } from '../ui/frameLoop'
import { WindowBody } from './bodies'
import { CELL, bottom } from './layout'
import {
  canOpen,
  closeWindow,
  dockWindow,
  fitToColumns,
  type Layout,
  moveWindow,
  newId,
  nextSpot,
  openInPanel,
  openWindow,
  PANEL_SIDES,
  type PanelSide,
  panelWindows,
  parkWindow,
  parseLayout,
  REFUSAL_TEXT,
  resizePanel,
  resizeWindow,
  retargetWindows,
  showTrack,
  openSize,
  setWindowTrack,
  tidyUp,
  type Win,
} from './store'
import { WINDOW_SPECS, WINDOW_TYPES, type WindowType } from './types'
import { Window } from './Window'
import './windows.css'

const STORAGE_KEY = 'px-layout'
const PREVIEW_ID = '__preview'
const DRAG_THRESHOLD = 4 // px before a press becomes a drag
const EDGE_SCROLL = 32 // px from the workspace edge where auto-scroll starts
const EXTRA_ROWS = 24 // empty rows below the lowest window, to drop into
const UNDO_MS = 5000 // how long TIDY UP offers UNDO
const MIN_GRID_CELLS = 24 // panels can't squeeze the grid smaller than this
const PAD_ARROW: Record<PanelSide, string> = { left: '<', right: '>', bottom: 'v' }

type Action =
  | { kind: 'move'; id: string; offX: number; offY: number } // offset of the pointer inside the window
  | { kind: 'new'; type: WindowType }
  | { kind: 'resize'; id: string; w0: number; h0: number }
  | { kind: 'panel'; side: PanelSide; t0: number }

type Drag = { action: Action; startX: number; startY: number; x: number; y: number; active: boolean }

type Preview = {
  layout: Layout
  activeId?: string
  parkHint?: boolean
  showPads?: boolean
  dropSide?: PanelSide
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

/** Where in a panel the pointer would insert: count of other windows before it. */
function insertionIndex(panel: HTMLElement, side: PanelSide, x: number, y: number, skip: string): number {
  let index = 0
  for (const el of panel.querySelectorAll<HTMLElement>('[data-win]')) {
    if (el.dataset.win === skip || el.dataset.win === PREVIEW_ID) continue
    const r = el.getBoundingClientRect()
    if (side === 'bottom' ? x > r.left + r.width / 2 : y > r.top + r.height / 2) index++
  }
  return index
}

export function WindowSystem() {
  const [layout, setLayout] = useState(loadLayout)
  const [preview, setPreview] = useState<Preview | null>(null)
  const tracks = useProject((p) => p.tracks)
  const keysTrackId = useProject((p) => p.keysTrackId)
  /** The track a track window shows (windows saved before tracks existed show the first). */
  const trackOf = (w: Win) =>
    WINDOW_SPECS[w.type].multi ? (tracks.find((t) => t.id === w.trackId) ?? tracks[0]) : undefined
  const keysTrack = tracks.find((t) => t.id === keysTrackId)
  /** The track a new track window starts on: the keyboard's, or for a piano roll the first synth track if that's a kit. */
  const startTrack = (type: WindowType): string => {
    const p = projectStore.get()
    if (type !== 'piano' || p.tracks.find((t) => t.id === p.keysTrackId)?.kind === 'synth') return p.keysTrackId
    return p.tracks.find((t) => t.kind === 'synth')?.id ?? p.keysTrackId
  }
  const layoutRef = useRef(layout)
  const mainRef = useRef<HTMLDivElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLElement>(null)
  const panelRefs = useRef<Partial<Record<PanelSide, HTMLDivElement | null>>>({})
  const padRefs = useRef<Partial<Record<PanelSide, HTMLDivElement | null>>>({})
  const dragging = useRef(false)
  const suppressClickUntil = useRef(0)

  const commit = (next: Layout) => {
    layoutRef.current = next
    setLayout(next)
  }

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
  }, [layout])

  // TIDY UP can be undone for a few seconds, and only until anything else
  // changes the layout (then `layout` is no longer the tidied one).
  const [tidyUndo, setUndo] = useState<{ before: Layout; after: Layout } | null>(null)
  const undo = tidyUndo && tidyUndo.after === layout ? tidyUndo : null
  useEffect(() => {
    if (!tidyUndo) return
    const t = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(t)
  }, [tidyUndo])
  const tidied = tidyUp(layout)
  const tidy = () => {
    if (undo) {
      commit(undo.before)
      setUndo(null)
      return
    }
    if (tidied === layout) return
    setUndo({ before: layout, after: tidied })
    commit(tidied)
    workspaceRef.current?.scrollTo({ top: 0 })
  }

  // A window opened or restored by clicking the dock can land below
  // everything else, out of sight; scroll just enough to show it.
  const reveal = useRef<string | null>(null)
  useEffect(() => {
    const id = reveal.current
    if (!id) return
    reveal.current = null
    workspaceRef.current?.querySelector(`[data-win="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [layout])

  /** Columns that fit in the workspace's visible width (excludes padding and scrollbar). */
  const cols = () => {
    const ws = workspaceRef.current
    if (!ws) return 1
    const css = getComputedStyle(ws)
    const inner = ws.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
    return Math.max(1, Math.floor(inner / CELL))
  }

  const fit = () => {
    const next = fitToColumns(layoutRef.current, cols())
    if (next !== layoutRef.current) commit(next)
  }

  // Keep grid windows inside the workspace when it gets narrower (browser
  // resize, a panel appearing, a saved layout from a wider screen). Not
  // during a drag, where panels come and go as previews.
  useEffect(() => {
    const ws = workspaceRef.current
    if (!ws) return
    const ro = new ResizeObserver(() => !dragging.current && fit())
    ro.observe(ws)
    return () => ro.disconnect()
    // Mount-only: reads current state through refs.
  }, [])

  // Undo / redo: a track window used last switches to the track that changed
  // (if none shows it already); the window itself then shows the bar and pitch.
  const lastUsed = useRef(new Map<WindowType, string>())
  useEffect(() => {
    const used = (e: PointerEvent) => {
      const id = (e.target as Element | null)?.closest?.('[data-win]')?.getAttribute('data-win')
      const w = id && layoutRef.current.windows.find((x) => x.id === id)
      if (w) lastUsed.current.set(w.type, w.id)
    }
    window.addEventListener('pointerdown', used, true)
    const off = projectStore.onReveal(() => {
      const r = projectStore.lastReveal()
      if (!r) return
      const tracks = projectStore.get().tracks
      const shows = (w: Win) => (tracks.find((t) => t.id === w.trackId) ?? tracks[0])?.id
      let next = showTrack(layoutRef.current, r.window, r.trackId, shows, lastUsed.current.get(r.window))
      // Note edits on synth tracks show in open piano rolls too.
      if (r.window === 'sequencer' && tracks.find((t) => t.id === r.trackId)?.kind === 'synth') next = showTrack(next, 'piano', r.trackId, shows, lastUsed.current.get('piano'))
      if (next !== layoutRef.current) commit(next)
    })
    return () => {
      window.removeEventListener('pointerdown', used, true)
      off()
    }
    // Mount-only: reads current state through refs.
  }, [])

  // Windows showing a deleted track switch to the keyboard's track.
  useEffect(() => {
    const next = retargetWindows(layoutRef.current, tracks.map((t) => t.id), keysTrackId)
    if (next !== layoutRef.current) commit(next)
  }, [tracks, keysTrackId])

  const actions: WindowActions = {
    openTrackWindow: (type, trackId) => {
      const l = layoutRef.current
      const id = newId()
      reveal.current = id
      commit(openWindow(l, type, nextSpot(l, WINDOW_SPECS[type].size, cols()), cols(), id, trackId))
    },
    setWindowTrack: (windowId, trackId) => commit(setWindowTrack(layoutRef.current, windowId, trackId)),
  }

  /** Works out what the layout would be if the drag ended now. */
  const resolve = (d: Drag, final: boolean): Preview => {
    const l = layoutRef.current
    const a = d.action

    if (a.kind === 'resize') {
      const size = { w: a.w0 + Math.round((d.x - d.startX) / CELL), h: a.h0 + Math.round((d.y - d.startY) / CELL) }
      return { layout: resizeWindow(l, a.id, size, cols()), activeId: a.id }
    }
    if (a.kind === 'panel') {
      const main = mainRef.current!.getBoundingClientRect()
      const delta = a.side === 'left' ? d.x - d.startX : a.side === 'right' ? d.startX - d.x : d.startY - d.y
      const room = Math.floor((a.side === 'bottom' ? main.height : main.width) / CELL) - MIN_GRID_CELLS
      return { layout: resizePanel(l, a.side, a.t0 + Math.round(delta / CELL), room) }
    }

    const win = a.kind === 'move' ? l.windows.find((w) => w.id === a.id) : undefined
    const type = a.kind === 'new' ? a.type : win?.type
    if (!type) return { layout: l }
    const ghost = { x: d.x, y: d.y, label: WINDOW_SPECS[type].tag }
    const refused = { layout: l, showPads: true, ghost: { ...ghost, label: `${ghost.label}: ${REFUSAL_TEXT.limit}` } }

    // Over the dock: park (or nothing, for new and already-parked windows).
    if (within(dockRef.current!.getBoundingClientRect(), d.x, d.y)) {
      if (!win || win.area === 'parked') return { layout: l, ghost }
      return { layout: parkWindow(l, win.id), parkHint: true, ghost }
    }

    // Over a dock target or an open panel: dock into that panel.
    let target: { side: PanelSide; index: number } | undefined
    for (const side of PANEL_SIDES) {
      const pad = padRefs.current[side]
      if (pad && within(pad.getBoundingClientRect(), d.x, d.y)) target = { side, index: Infinity }
    }
    for (const side of PANEL_SIDES) {
      const panel = panelRefs.current[side]
      if (!target && panel && within(panel.getBoundingClientRect(), d.x, d.y)) {
        target = { side, index: insertionIndex(panel, side, d.x, d.y, win?.id ?? '') }
      }
    }
    if (target) {
      const id = win?.id ?? (final ? newId() : PREVIEW_ID)
      const next = win ? dockWindow(l, win.id, target.side, target.index) : openInPanel(l, type, target.side, target.index, id, startTrack(type))
      return next === l ? refused : { layout: next, activeId: id, showPads: true, dropSide: target.side }
    }

    // Anywhere else: the grid. The window follows the pointer, held inside
    // the workspace's edges (e.g. over the header it sticks to the top row).
    const ws = workspaceRef.current!
    const r = ws.getBoundingClientRect()
    const cellAt = (offX: number, offY: number) => ({
      x: Math.round((clamp(d.x, r.left, r.right) - r.left + ws.scrollLeft - offX) / CELL),
      y: Math.round((clamp(d.y, r.top, r.bottom) - r.top + ws.scrollTop - offY) / CELL),
    })
    if (win && a.kind === 'move') {
      const next = moveWindow(l, win.id, cellAt(a.offX, a.offY), cols())
      return next === l ? refused : { layout: next, activeId: win.id, showPads: true }
    }
    // New window: the pointer holds it by the title bar.
    const id = final ? newId() : PREVIEW_ID
    const next = openWindow(l, type, cellAt(CELL * 2, CELL), cols(), id, startTrack(type), openSize(type, projectStore.get().tracks.length))
    return next === l ? refused : { layout: next, activeId: id, showPads: true }
  }

  /** Scrolls the workspace while a drag is held near or past its edges. */
  const autoScroll = (d: Drag) => () => {
    const ws = workspaceRef.current
    if (!ws || d.action.kind === 'panel') return
    if (within(dockRef.current!.getBoundingClientRect(), d.x, d.y)) return
    const r = ws.getBoundingClientRect()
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
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', onKey)
      dragging.current = false
      setPreview(null)
      requestAnimationFrame(fit) // the workspace may have changed size
    }
    const onMove = (ev: PointerEvent) => {
      d.x = ev.clientX
      d.y = ev.clientY
      if (!d.active && Math.hypot(d.x - d.startX, d.y - d.startY) < DRAG_THRESHOLD) return
      if (!d.active) {
        d.active = true
        dragging.current = true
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
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && end()

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', onKey)
  }

  const clicked = () => performance.now() > suppressClickUntil.current

  /** Renders a window (or its drop placeholder) with all its controls wired up. */
  const renderWindow = (w: Win, inPanel: boolean) => {
    // The dragged window shows as a placeholder in panels until dropped, so
    // its contents don't remount on every pointer move.
    if (w.id === PREVIEW_ID || (inPanel && preview?.activeId === w.id)) {
      return <Window key={w.id} win={w} inPanel={inPanel} active placeholder />
    }
    return (
      <Window
        key={w.id}
        win={w}
        track={trackOf(w)}
        isKeys={trackOf(w)?.id === keysTrackId}
        subtitle={w.type === 'keyboard' && keysTrack ? ` -> ${keysTrack.name}` : undefined}
        trackOptions={w.type === 'sequencer' ? tracks.filter((t) => t.kind !== 'input') : w.type === 'piano' ? tracks.filter((t) => t.kind === 'synth') : tracks}
        onTrackChange={(id) => actions.setWindowTrack(w.id, id)}
        onTitleDoubleClick={() => {
          const t = trackOf(w)
          if (t) projectStore.set((p) => setKeysTrack(p, t.id))
        }}
        inPanel={inPanel}
        active={preview?.activeId === w.id}
        onDragStart={(e) => {
          const r = e.currentTarget.parentElement!.getBoundingClientRect()
          // Hold it by the same spot, but within its grid size (panel windows can be bigger).
          const offX = Math.min(e.clientX - r.left, w.w * CELL - CELL * 3)
          const offY = Math.min(e.clientY - r.top, CELL * 2)
          begin(e, { kind: 'move', id: w.id, offX, offY })
        }}
        onResizeStart={(e) => begin(e, { kind: 'resize', id: w.id, w0: w.w, h0: w.h })}
        onPark={() => commit(parkWindow(layout, w.id))}
        onClose={() => commit(closeWindow(layout, w.id))}
      >
        <WindowBody type={w.type} trackId={trackOf(w)?.id} />
      </Window>
    )
  }

  const view = preview?.layout ?? layout
  const grid = view.windows.filter((w) => w.area === 'grid')
  const parked = layout.windows.filter((w) => w.area === 'parked')
  const contentW = Math.max(...grid.map((w) => w.x + w.w), 0) * CELL
  const contentH = (bottom(grid) + EXTRA_ROWS) * CELL
  const collapsed = layout.dockCollapsed

  return (
    <WindowActionsContext value={actions}>
    <div className="ws-root">
      <nav ref={dockRef} className={`dock${collapsed ? ' collapsed' : ''}${preview?.parkHint ? ' park-hint' : ''}`}>
        <button
          className="dock-toggle"
          aria-label={collapsed ? 'Expand dock' : 'Collapse dock'}
          onClick={() => commit({ ...layout, dockCollapsed: !collapsed })}
        >
          {collapsed ? '>>' : '<< DOCK'}
        </button>
        <button
          className={`dock-toggle dock-tidy${undo ? ' undo' : ''}`}
          disabled={!undo && tidied === layout}
          title={undo ? 'Put the windows back where they were' : tidied === layout ? 'Nothing to tidy: no gaps above windows' : 'Move all windows up to close the gaps'}
          onClick={tidy}
        >
          {collapsed ? (undo ? 'UND' : 'TDY') : undo ? 'UNDO TIDY' : 'TIDY UP'}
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
                  onClick={() => {
                    if (refusal || !clicked()) return
                    const id = newId()
                    reveal.current = id
                    const size = openSize(type, tracks.length)
                    commit(openWindow(layout, type, nextSpot(layout, size, cols()), cols(), id, startTrack(type), size))
                  }}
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
                  onClick={() => {
                    if (!clicked()) return
                    reveal.current = w.id
                    commit(moveWindow(layout, w.id, nextSpot(layout, w, cols()), cols()))
                  }}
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

      <div ref={mainRef} className="ws-main">
        <div ref={workspaceRef} className="workspace">
          <div className="workspace-canvas" style={{ width: contentW, height: contentH }}>
            {grid.map((w) => renderWindow(w, false))}
          </div>
        </div>

        {PANEL_SIDES.map((side) => {
          const members = panelWindows(view, side)
          if (members.length === 0) return null
          const size = view.panels[side] * CELL
          return (
            <div
              key={side}
              ref={(el) => {
                panelRefs.current[side] = el
              }}
              className={`edge-panel panel-${side}${preview?.dropSide === side ? ' drop-hint' : ''}`}
              style={side === 'bottom' ? { height: size } : { width: size }}
            >
              <div className="edge-panel-inner">{members.map((w) => renderWindow(w, true))}</div>
              <div
                className="panel-split"
                title="Drag to resize panel"
                onPointerDown={(e) => begin(e, { kind: 'panel', side, t0: layout.panels[side] })}
              />
            </div>
          )
        })}

        {preview?.showPads &&
          PANEL_SIDES.map((side) => (
            <div
              key={side}
              ref={(el) => {
                padRefs.current[side] = el
              }}
              className={`dock-pad pad-${side}${preview.dropSide === side ? ' over' : ''}`}
              title={`Dock to ${side}`}
            >
              {PAD_ARROW[side]}
            </div>
          ))}
      </div>

      {preview?.ghost && (
        <div className="drag-ghost" style={{ left: preview.ghost.x + 12, top: preview.ghost.y + 12 }}>
          {preview.ghost.label}
        </div>
      )}
    </div>
    </WindowActionsContext>
  )
}
