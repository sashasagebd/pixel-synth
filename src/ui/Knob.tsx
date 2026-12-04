/**
 * Pixel knob: an arc of square blocks that light up with the value. Drag up
 * or down to turn (Shift for fine control), double-click to reset, arrow keys
 * when focused. The value replaces the label while dragging or hovering.
 */

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { fromKnob, type ParamSpec, toKnob } from '../state/sound'
import { type AutoRef, useAutomated, useAutoTouch } from './useAutomated'
import { isLearning, learnTargetOf, midiLearn, useMidiLearn } from '../midi/midiLearn'
import { MidiLearnMenu } from './lazyMenus'
import { hasWebMidi } from '../midi/midi'

const BLOCKS = 13
const DRAG_PX = 150 // full range per this many pixels of vertical drag
const FINE = 0.1 // Shift multiplier
const KEY_STEP = 0.02

/** Block centres around a 270-degree arc, rounded to whole units so they stay crisp. */
const POSITIONS = Array.from({ length: BLOCKS }, (_, i) => {
  const angle = ((135 + (270 * i) / (BLOCKS - 1)) * Math.PI) / 180
  return { x: Math.round(10 + 7.5 * Math.cos(angle) - 1.5), y: Math.round(10 + 7.5 * Math.sin(angle) - 1.5) }
})

type Props = {
  spec: ParamSpec
  value: number
  onChange: (v: number) => void
  /** Overrides the spec's label (e.g. when two sections share "A D S R"). */
  label?: string
  /** The setting an automation lane can move (Milestone 20): marked, and showing the lane's value while SONG plays. */
  auto?: AutoRef
}

export function Knob({ spec, value: own, onChange, label = spec.label, auto }: Props) {
  const [active, setActive] = useState(false)
  const drag = useRef<{ y: number; k: number } | null>(null)
  const { shown, automated } = useAutomated(auto, own)
  const touch = useAutoTouch(auto)
  const value = touch.value ?? shown
  // MIDI learn (Milestone 22): right-click for LEARN / FORGET.
  const learnTarget = auto && hasWebMidi ? learnTargetOf(auto) : undefined // no MIDI in this browser: no learn
  const learnState = useMidiLearn()
  const learning = !!learnTarget && isLearning(learnState, learnTarget)
  const link = learnTarget && learnState.links.length > 0 ? midiLearn.linkFor(learnTarget) : undefined
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const k = toKnob(spec, value)
  // Bipolar parameters light from the centre (e.g. octave, envelope amount).
  const bipolar = spec.min < 0 && spec.max > 0
  const zero = bipolar ? toKnob(spec, 0) : 0
  const at = Math.round(k * (BLOCKS - 1))
  const from = Math.round(zero * (BLOCKS - 1))
  const lit = (i: number) => (at >= from ? i >= from && i <= at : i >= at && i <= from)

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    if (learning) midiLearn.cancel()
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { y: e.clientY, k }
    setActive(true)
    touch.begin(value)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const delta = ((d.y - e.clientY) / DRAG_PX) * (e.shiftKey ? FINE : 1)
    const v = fromKnob(spec, d.k + delta)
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
    // Stepped params move a whole step; others a small fraction of the knob.
    if (spec.step) onChange(fromKnob(spec, toKnob(spec, own + dir * spec.step)))
    else onChange(fromKnob(spec, k + dir * KEY_STEP * (e.shiftKey ? FINE : 1)))
  }

  return (
    <div
      className={`knob${active ? ' active' : ''}${automated ? ' auto' : ''}${learning ? ' learning' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={value}
      aria-valuetext={spec.format(value)}
      title={`${label} ${spec.format(value)}${automated ? ' (automated: a Song lane moves it while SONG plays)' : ''}${link ? ` (MIDI CC ${link.cc})` : ''} (double-click to reset${learnTarget ? ', right-click for MIDI learn' : ''})`}
      onContextMenu={(e) => {
        if (!learnTarget) return
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onChange(spec.default)}
      onKeyDown={onKeyDown}
    >
      <svg viewBox="0 0 20 20" shapeRendering="crispEdges" aria-hidden>
        {POSITIONS.map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={3} height={3} className={i === at ? 'tip' : lit(i) ? 'on' : 'off'} />
        ))}
      </svg>
      <span className="knob-label">{learning ? 'TURN' : active ? spec.format(value) : label}</span>
      {menu && learnTarget && <MidiLearnMenu target={learnTarget} name={label} at={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
