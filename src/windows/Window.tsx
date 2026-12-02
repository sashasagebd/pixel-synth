import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { CELL } from './layout'
import type { Win } from './store'
import { WINDOW_SPECS } from './types'

type Props = {
  win: Win
  /** Being dragged or resized. */
  active: boolean
  /** Drop preview for a window that doesn't exist yet. */
  placeholder?: boolean
  onDragStart?: (e: ReactPointerEvent) => void
  onResizeStart?: (e: ReactPointerEvent) => void
  onPark?: () => void
  onClose?: () => void
  children?: ReactNode
}

export function Window({ win, active, placeholder, onDragStart, onResizeStart, onPark, onClose, children }: Props) {
  const spec = WINDOW_SPECS[win.type]
  // One cell of each window is the gap to its neighbours (and room for the shadow).
  const style = {
    left: win.x * CELL,
    top: win.y * CELL,
    width: win.w * CELL - CELL,
    height: win.h * CELL - CELL,
  }

  if (placeholder) {
    return (
      <div className="win win-placeholder" style={style}>
        {spec.title}
      </div>
    )
  }

  return (
    <section className={`win${active ? ' win-active' : ''}`} style={style} aria-label={spec.title}>
      <header
        className="win-title"
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest('button')) onDragStart?.(e)
        }}
      >
        <span className="win-tag">{spec.tag}</span>
        <span className="win-name">{spec.title}</span>
        <button className="win-btn win-btn-park" title="Park in dock" aria-label={`Park ${spec.title}`} onClick={onPark}>
          _
        </button>
        <button className="win-btn" title="Close" aria-label={`Close ${spec.title}`} onClick={onClose}>
          x
        </button>
      </header>
      <div className="win-body">{children}</div>
      <div className="win-resize" onPointerDown={onResizeStart} aria-hidden />
    </section>
  )
}
