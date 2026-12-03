import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import { useTake } from '../app/useTake'
import { projectStore, useHistory } from '../state/projectStore'
import { isTextField } from './textField'

const MESSAGE_MS = 2500

/**
 * UNDO / REDO in the header (Milestone 14), with Ctrl+Z, Ctrl+Shift+Z and
 * Ctrl+Y. A short message says what changed, then fades.
 */
export function UndoButtons() {
  const { undo, redo } = useHistory()
  const take = useTake(useApp().takes)
  // A take in progress depends on the input track and (in time) the tempo.
  const recording = take.phase === 'time' || take.phase === 'free'
  const [message, setMessage] = useState<{ text: string; n: number } | null>(null)

  const run = (which: 'undo' | 'redo') => {
    if (recording) return setMessage((m) => ({ text: `NO ${which.toUpperCase()} WHILE RECORDING`, n: (m?.n ?? 0) + 1 }))
    const label = which === 'undo' ? projectStore.undo() : projectStore.redo()
    const text = label ? `${which.toUpperCase()}: ${label}` : `NOTHING TO ${which.toUpperCase()}`
    setMessage((m) => ({ text, n: (m?.n ?? 0) + 1 }))
  }
  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextField(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'z') runRef.current(e.shiftKey ? 'redo' : 'undo')
      else if (key === 'y' && !e.shiftKey) runRef.current('redo')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])

  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(null), MESSAGE_MS)
    return () => clearTimeout(id)
  }, [message])

  const off = recording ? ' (not while recording)' : ''
  return (
    <span className="undo">
      <span className="seq-group" role="group" aria-label="Undo and redo">
        <button className="seq-btn" disabled={!undo || recording} title={undo ? `Undo ${undo} (Ctrl+Z)${off}` : 'Nothing to undo'} onClick={() => run('undo')}>
          UNDO
        </button>
        <button className="seq-btn" disabled={!redo || recording} title={redo ? `Redo ${redo} (Ctrl+Shift+Z)${off}` : 'Nothing to redo'} onClick={() => run('redo')}>
          REDO
        </button>
      </span>
      {message && (
        <span key={message.n} className="prj-status undo-msg" role="status" title={message.text}>
          {message.text}
        </span>
      )}
    </span>
  )
}
