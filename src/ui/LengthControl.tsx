/**
 * LEN for a pattern (Milestone 21): its length in bars, with - / + (Shift:
 * 4 bars at a time). Drawing past the end also lengthens it; shortening
 * keeps the notes past the new end, hidden, so lengthening brings them back.
 */

import { MAX_BARS } from '../state/project'

type Props = { bars: number; onChange: (bars: number) => void; labelClassName?: string }

export function LengthControl({ bars, onChange, labelClassName }: Props) {
  const by = (e: { shiftKey: boolean }) => (e.shiftKey ? 4 : 1)
  return (
    <span className="seq-group" role="group" aria-label="Pattern length in bars">
      <span className={labelClassName}>LEN</span>
      <button
        className="seq-btn"
        disabled={bars <= 1}
        aria-label="Shorter"
        title="A bar shorter (Shift: 4). Notes past the end are kept, hidden."
        onClick={(e) => onChange(Math.max(1, bars - by(e)))}
      >
        -
      </button>
      <span className="seq-len" title={`${bars} bar${bars > 1 ? 's' : ''}`}>
        {bars}
      </span>
      <button
        className="seq-btn"
        disabled={bars >= MAX_BARS}
        aria-label="Longer"
        title="A bar longer (Shift: 4). Drawing past the end lengthens it too."
        onClick={(e) => onChange(Math.min(MAX_BARS, bars + by(e)))}
      >
        +
      </button>
    </span>
  )
}
