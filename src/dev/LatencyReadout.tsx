// Dev-only: shows the browser-reported audio latency. This is the output side
// only; MIDI-to-sound latency also includes MIDI delivery and event handling.

import { useEffect, useState } from 'react'
import './dev.css'
import type { AudioEngine } from '../audio/engine'

const ms = (s: number | undefined) => (s === undefined ? '?' : `${(s * 1000).toFixed(1)}`)

export default function LatencyReadout({ engine }: { engine: AudioEngine }) {
  const [text, setText] = useState('')

  useEffect(() => {
    const update = () => {
      const { baseLatency, outputLatency } = engine.ctx
      const total = (baseLatency ?? 0) + (outputLatency ?? 0)
      setText(`LAT base ${ms(baseLatency)} + out ${ms(outputLatency)} = ${ms(total)} ms`)
    }
    update()
    // outputLatency can settle after start and change with the output device.
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [engine])

  return <small className="dev-dim">{text}</small>
}
