/**
 * Vertical pixel fader for a level (gain 0..1, shown in dB; the top is 0 dB).
 * Drag up or down (Shift for fine control), double-click to reset, arrow keys
 * when focused (1 dB a step, Shift for 0.1 dB). Fills its container's height.
 */

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { type AutoRef, useAutomated, useAutoTouch } from './useAutomated'
import { isLearning, learnTargetOf, midiLearn, useMidiLearn } from '../midi/midiLearn'
import { MidiLearnMenu } from './lazyMenus'
import { hasWebMidi } from '../midi/midi'
import { dbToGain, FADER_FLOOR_DB, FADER_MARKS, faderToGain, formatDb, gainToDb, gainToFader } from '../state/mix'

const FINE = 0.1 // Shift multiplier for dragging

type Props = {
  value: number
  onChange: (gain: number) => void
  /** Double-click goes back to this. */
  defaultValue: number
  label: string
  /** The setting an automation lane can move (Milestone 20). */
  auto?: AutoRef
}

export function Fader({ value: own, onChange, defaultValue, label, auto }: Props) {
  const { shown, automated } = useAutomated(auto, own)
  const touch = useAutoTouch(auto)
  const value = touch.value ?? shown
  // MIDI learn (Milestone 22): right-click for LEARN / FORGET.
  const learnTarget = auto && hasWebMidi ? learnTargetOf(auto) : undefined // no MIDI in this browser: no learn
  const learnState = useMidiLearn()
  const learning = !!learnTarget && isLearning(learnState, learnTarget)
  const link = learnTarget && learnState.links.length > 0 ? midiLearn.linkFor(learnTarget) : undefined
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; pos: number } | null>(null)
  const [active, setActive] = useState(false)
  const pos = gainToFader(value)

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    if (learning) midiLearn.cancel()
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { y: e.clientY, pos }
    setActive(true)
    touch.begin(value)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const h = ref.current?.clientHeight ?? 0
    if (!d || h === 0) return
    const next = d.pos + ((d.y - e.clientY) / h) * (e.shiftKey ? FINE : 1)
    const v = faderToGain(Math.max(0, Math.min(1, next)))
    if (!touch.move(v)) onChange(v)
  }
  const end = () => {
    drag.current = null
    setActive(false)
    touch.end()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const db = Math.max(FADER_FLOOR_DB, gainToDb(value)) + dir * (e.shiftKey ? 0.1 : 1)
    onChange(db <= FADER_FLOOR_DB ? 0 : Math.min(1, dbToGain(db)))
  }

  return (
    <div
      ref={ref}
      className={`fader${active ? ' active' : ''}${automated ? ' auto' : ''}${learning ? ' learning' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={value}
      aria-valuetext={`${formatDb(value)} dB`}
      title={`${label} ${formatDb(value)} dB${automated ? ' (automated: a Song lane moves it while SONG plays)' : ''}${link ? ` (MIDI CC ${link.cc})` : ''}${learning ? ' (MIDI learn: move a fader or knob on your device)' : ''} (double-click to reset${learnTarget ? ', right-click for MIDI learn' : ''})`}
      onContextMenu={(e) => {
        if (!learnTarget) return
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onChange(defaultValue)}
      onKeyDown={onKeyDown}
    >
      {/* The rail leaves room for the cap at both ends of its travel. */}
      <span className="fader-rail" aria-hidden>
        <span className="fader-slot" />
        {FADER_MARKS.map((db) => (
          <span key={db} className={`fader-mark${db === 0 ? ' zero' : ''}`} style={{ bottom: `${gainToFader(dbToGain(db)) * 100}%` }} />
        ))}
        <span className="fader-cap" style={{ bottom: `${pos * 100}%` }} />
      </span>
      {menu && learnTarget && <MidiLearnMenu target={learnTarget} name={label} at={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
