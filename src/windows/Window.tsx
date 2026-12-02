import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { Track } from '../state/project'
import { CELL } from './layout'
import type { Win } from './store'
import { WINDOW_SPECS } from './types'

type Props = {
  win: Win
  /** Shown after the window title, e.g. " -> Bass" on the keyboard. */
  subtitle?: string
  /** For track windows: the track shown, with a picker to switch it. */
  track?: Track
  trackOptions?: readonly Track[]
  onTrackChange?: (trackId: string) => void
  /** This window's track is the one the keyboard plays: its tag changes color. */
  isKeys?: boolean
  onTitleDoubleClick?: () => void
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
  const { win, subtitle, track, trackOptions, onTrackChange, isKeys, onTitleDoubleClick } = props
  const { inPanel = false, active, placeholder, onDragStart, onResizeStart, onPark, onClose, children } = props
  const spec = WINDOW_SPECS[win.type]
  const style: CSSProperties = { ...placement(win, inPanel) }
  if (track) (style as Record<string, string>)['--win-track'] = `var(--px-track-${track.color})`
  const cls = `win${inPanel ? ' win-in-panel' : ''}${active ? ' win-active' : ''}${track ? ' win-track' : ''}${isKeys ? ' win-keys' : ''}`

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
        title={track ? 'Double-click: play this track from the keyboard' : undefined}
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest('button, select')) onDragStart?.(e)
        }}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest('button, select')) onTitleDoubleClick?.()
        }}
      >
        <span className="win-tag" title={isKeys ? 'The keyboard plays this track' : undefined}>
          {spec.tag}
        </span>
        <span className="win-name">
          {spec.title}
          {subtitle}
        </span>
        {track && trackOptions && (
          <select
            className="win-track-select"
            value={track.id}
            aria-label={`${spec.title} track`}
            onChange={(e) => onTrackChange?.(e.target.value)}
          >
            {trackOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <span className="win-spacer" />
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
