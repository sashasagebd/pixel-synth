/**
 * Right-click on a knob or fader (Milestone 22): LEARN links the next
 * hardware knob or fader moved; FORGET removes the link. Track settings
 * follow the keyboard track.
 */

import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../app/context'
import { type LearnTarget, midiLearn, useMidiLearn } from '../midi/midiLearn'
import './dialog.css'

type Props = { target: LearnTarget; name: string; at: { x: number; y: number }; onClose: () => void }

export function MidiLearnMenu({ target, name, at, onClose }: Props) {
  const { midi } = useApp()
  useMidiLearn() // re-render when links change
  const link = midiLearn.linkFor(target)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  return createPortal(
    // React passes events from a portal up to the knob; keep clicks here from turning it.
    <div
      className="midi-menu"
      ref={ref}
      role="menu"
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="midi-menu-title">MIDI: {name}</div>
      <div className="hint">
        {link ? `CC ${link.cc}, CHANNEL ${link.channel + 1}` : 'NOT LINKED'}
        {target.trackId === 'keys' && ' (KEYBOARD TRACK)'}
      </div>
      {!midi && <div className="hint">Start audio and connect a MIDI device first.</div>}
      <div className="dlg-buttons">
        <button
          className="seq-btn"
          role="menuitem"
          disabled={!midi}
          title="Then turn a knob or fader on your MIDI device"
          onClick={() => {
            midiLearn.learn(target)
            onClose()
          }}
        >
          LEARN
        </button>
        {link && (
          <button
            className="seq-btn danger"
            role="menuitem"
            onClick={() => {
              midiLearn.forget(target)
              onClose()
            }}
          >
            FORGET
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}
