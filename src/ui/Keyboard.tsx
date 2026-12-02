import { useRef } from 'react'

type Props = {
  startNote: number
  octaves: number
  activeNotes: ReadonlySet<number>
  onNoteOn: (note: number) => void
  onNoteOff: (note: number) => void
}

const BLACK = new Set([1, 3, 6, 8, 10])
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function Keyboard({ startNote, octaves, activeNotes, onNoteOn, onNoteOff }: Props) {
  // Track which note each pointer is holding so drags glide across keys.
  const held = useRef(new Map<number, number>())

  const press = (pointerId: number, note: number) => {
    const prev = held.current.get(pointerId)
    if (prev === note) return
    if (prev !== undefined) onNoteOff(prev)
    held.current.set(pointerId, note)
    onNoteOn(note)
  }

  const release = (pointerId: number) => {
    const prev = held.current.get(pointerId)
    if (prev === undefined) return
    held.current.delete(pointerId)
    onNoteOff(prev)
  }

  const notes = Array.from({ length: octaves * 12 + 1 }, (_, i) => startNote + i)

  return (
    <div className="keyboard" onPointerLeave={(e) => release(e.pointerId)}>
      {notes.map((note) => {
        const isBlack = BLACK.has(note % 12)
        const cls = ['key', isBlack ? 'key-black' : 'key-white', activeNotes.has(note) && 'key-active']
          .filter(Boolean)
          .join(' ')
        return (
          <button
            key={note}
            className={cls}
            aria-label={`${NAMES[note % 12]}${Math.floor(note / 12) - 1}`}
            onPointerDown={(e) => {
              e.currentTarget.releasePointerCapture(e.pointerId)
              press(e.pointerId, note)
            }}
            onPointerEnter={(e) => e.buttons & 1 && press(e.pointerId, note)}
            onPointerUp={(e) => release(e.pointerId)}
            onPointerCancel={(e) => release(e.pointerId)}
          />
        )
      })}
    </div>
  )
}
