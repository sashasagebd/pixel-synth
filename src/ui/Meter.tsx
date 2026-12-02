import { useEffect, useRef } from 'react'
import type { MeterReading } from '../audio/engine'
import { onFrame } from './frameLoop'

const DB_FLOOR = -48
const SEGMENT_PX = 4 // CSS px per segment, plus a 1px gap

function toLevel(amp: number): number {
  if (amp <= 0) return 0
  const db = 20 * Math.log10(amp)
  return Math.min(1, Math.max(0, (db - DB_FLOOR) / -DB_FLOOR))
}

export type MeterSource = (listener: (r: MeterReading) => void) => () => void

type Props = {
  /** Where readings come from (master or a track channel); null before audio starts. */
  source: MeterSource | null
  /** Segments run left to right instead of bottom to top. */
  horizontal?: boolean
  label?: string
}

/**
 * Blocky segmented level meter that fills its container. Readings arrive from
 * a worklet; drawing happens on the shared frame loop, in whole device pixels
 * so segments stay crisp at any size.
 */
export function Meter({ source, horizontal = false, label = 'Level' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let latest: MeterReading = { peak: 0, rms: 0 }
    let shownRms = 0
    let peakHold = 0
    const unsubscribe = source?.((r) => (latest = r))

    const resize = new ResizeObserver(([entry]) => {
      const dpr = devicePixelRatio
      canvas.width = Math.round(entry.contentRect.width * dpr)
      canvas.height = Math.round(entry.contentRect.height * dpr)
    })
    resize.observe(canvas)

    // Live style object, so palette changes show up without remounting.
    const css = getComputedStyle(canvas)
    const color = (name: string) => css.getPropertyValue(name).trim()

    const draw = () => {
      const { width, height } = canvas
      if (width === 0 || height === 0) return
      const dpr = devicePixelRatio
      const gap = Math.max(1, Math.round(dpr))
      const segH = Math.round(SEGMENT_PX * dpr)
      const length = horizontal ? width : height
      const segments = Math.max(4, Math.floor((length + gap) / (segH + gap)))

      // Fast attack, slow release.
      const target = toLevel(latest.rms)
      shownRms = target > shownRms ? target : shownRms * 0.9 + target * 0.1
      peakHold = Math.max(toLevel(latest.peak), peakHold - 0.01)
      const lit = Math.round(shownRms * segments)
      const peakSeg = Math.min(segments - 1, Math.floor(peakHold * segments))

      const off = color('--px-bg-2')
      const low = color('--px-green')
      const mid = color('--px-yellow')
      const high = color('--px-red')

      ctx.fillStyle = color('--px-bg')
      ctx.fillRect(0, 0, width, height)
      for (let i = 0; i < segments; i++) {
        const zone = i >= segments - 2 ? high : i >= segments * 0.7 ? mid : low
        ctx.fillStyle = i < lit || (i === peakSeg && peakHold > 0.02) ? zone : off
        const at = i * (segH + gap)
        if (horizontal) ctx.fillRect(at, 0, segH, height)
        else ctx.fillRect(0, height - at - segH, width, segH)
      }
    }
    const stop = onFrame(draw)

    return () => {
      stop()
      resize.disconnect()
      unsubscribe?.()
    }
  }, [source, horizontal])

  return <canvas ref={canvasRef} className="meter-canvas" aria-label={label} />
}
