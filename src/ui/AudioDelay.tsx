/**
 * AUDIO DELAY in Settings (Milestone 24): the delay the browser reports from
 * a note being played to it reaching the speakers, and how to lower it.
 * Output side only; a MIDI keyboard adds a little on top.
 */

import { useEffect, useState } from 'react'
import { useApp } from '../app/context'

export function AudioDelay() {
  const { engine } = useApp()
  const [ms, setMs] = useState<number | null>(null)

  useEffect(() => {
    if (!engine) return
    const update = () => {
      const { baseLatency, outputLatency } = engine.ctx
      setMs(Math.round(((baseLatency ?? 0) + (outputLatency ?? 0)) * 1000))
    }
    update()
    const id = setInterval(update, 2000) // it can settle after start, and changes with the output device
    return () => clearInterval(id)
  }, [engine])

  return (
    <>
      <h3>AUDIO DELAY</h3>
      <p>{engine ? (ms ? `About ${ms} ms from a key to the speakers.` : 'This browser does not report its audio delay.') : 'Start audio to see the delay.'}</p>
      <p className="hint">
        To lower it: use Chrome or Edge; plug in headphones or an audio interface by wire (Bluetooth adds 100 ms or more); close other
        apps that play sound.
      </p>
    </>
  )
}
