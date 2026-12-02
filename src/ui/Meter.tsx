import { useEffect, useRef } from 'react'
import type { AudioEngine, MeterReading } from '../audio/engine'

type Props = {
  engine: AudioEngine | null
  segments?: number
  label?: string
}

const DB_FLOOR = -48

function toLevel(amp: number): number {
  if (amp <= 0) return 0
  const db = 20 * Math.log10(amp)
  return Math.min(1, Math.max(0, (db - DB_FLOOR) / -DB_FLOOR))
}

/**
 * Blocky segmented level meter. Readings arrive from the worklet; drawing
 * happens on rAF so the audio thread never waits on the UI.
 */
export function Meter({ engine, segments = 16, label = 'MASTER' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let latest: MeterReading = { peak: 0, rms: 0 }
    let shownRms = 0
    let peakHold = 0
    let raf = 0
    const unsubscribe = engine?.onMasterMeter((r) => (latest = r))

    // Live style object, so palette changes show up without remounting.
    const css = getComputedStyle(canvas)
    const color = (name: string) => css.getPropertyValue(name).trim()

    const draw = () => {
      const colors = {
        off: color('--px-bg-2'),
        low: color('--px-green'),
        mid: color('--px-yellow'),
        high: color('--px-red'),
      }
      // Fast attack, slow release, on integer segments only.
      const target = toLevel(latest.rms)
      shownRms = target > shownRms ? target : shownRms * 0.9 + target * 0.1
      peakHold = Math.max(toLevel(latest.peak), peakHold - 0.01)

      const { width, height } = canvas
      const gap = 1
      const segH = Math.floor((height - gap * (segments - 1)) / segments)
      const lit = Math.round(shownRms * segments)
      const peakSeg = Math.min(segments - 1, Math.floor(peakHold * segments))

      ctx.clearRect(0, 0, width, height)
      for (let i = 0; i < segments; i++) {
        const y = height - (i + 1) * segH - i * gap
        const zone = i >= segments - 2 ? colors.high : i >= segments * 0.7 ? colors.mid : colors.low
        ctx.fillStyle = i < lit || (i === peakSeg && peakHold > 0.02) ? zone : colors.off
        ctx.fillRect(0, y, width, segH)
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(raf)
      unsubscribe?.()
    }
  }, [engine, segments])

  return (
    <div className="meter">
      <canvas ref={canvasRef} width={12} height={segments * 5 - 1} className="meter-canvas" />
      <span className="meter-label">{label}</span>
    </div>
  )
}
