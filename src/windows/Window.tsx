import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { CELL } from './layout'
import type { Win } from './store'
import { WINDOW_SPECS } from './types'

type Props = {
  win: Win
  /** Shown after the window type, e.g. the track name. */
  subtitle?: string
  /** In an edge panel instead of on the grid: sized by the panel, no resize grip. */
  inPanel?: boolean
  /** Being dragged or resized. */
  active?: boolean
  /** Drop preview instead of the real window. */
  placeholder?: boolean
  onDragStart?: (e: ReactPointerEvent) => void
  onResizeStart?: (e: ReactPointerEvent) => void
  onPark?: () => void
  onClose?: () => void
  children?: ReactNode
}

/** Grid windows are placed by cell; panel windows share the panel by their usual size. */
function placement(win: Win, inPanel: boolean): CSSProperties {
  const spec = WINDOW_SPECS[win.type]
  if (inPanel) {
    const along = win.area === 'bottom' ? spec.size.w : spec.size.h
    return {
      flex: `${along} 1 0px`,
      minWidth: win.area === 'bottom' ? spec.min.w * CELL - CELL : undefined,
      minHeight: win.area === 'bottom' ? undefined : spec.min.h * CELL - CELL,
    }
  }
  // One cell of each grid window is the gap to its neighbours (and room for the shadow).
  return { left: win.x * CELL, top: win.y * CELL, width: win.w * CELL - CELL, height: win.h * CELL - CELL }
}

export function Window(props: Props) {
  const { win, subtitle, inPanel = false, active, placeholder, onDragStart, onResizeStart, onPark, onClose, children } = props
  const spec = WINDOW_SPECS[win.type]
  const style = placement(win, inPanel)
  const cls = `win${inPanel ? ' win-in-panel' : ''}${active ? ' win-active' : ''}`

  if (placeholder) {
    return (
      <div className={`${cls} win-placeholder`} style={style} data-win={win.id}>
        {spec.title}
      </div>
    )
  }

  return (
    <section className={cls} style={style} aria-label={spec.title} data-win={win.id}>
      <header
        className="win-title"
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest('button')) onDragStart?.(e)
        }}
      >
        <span className="win-tag">{spec.tag}</span>
        <span className="win-name">
          {spec.title}
          {subtitle && `: ${subtitle}`}
        </span>
        <button className="win-btn win-btn-park" title="Park in dock" aria-label={`Park ${spec.title}`} onClick={onPark}>
          _
        </button>
        <button className="win-btn" title="Close" aria-label={`Close ${spec.title}`} onClick={onClose}>
          x
        </button>
      </header>
      <div className="win-body">{children}</div>
      {!inPanel && <div className="win-resize" onPointerDown={onResizeStart} aria-hidden />}
    </section>
  )
}
