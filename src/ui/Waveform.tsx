/**
 * Waveform trim editor for a sample row: pixel bars of the sample with two
 * draggable handles. The picture shows what you hear, so it flips when the
 * row is reversed, and the left handle is always where playback begins.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { MIN_TRIM } from '../state/project'
import { formatDuration } from '../samples/library'
import { samplePeaks } from '../samples/peaks'

const BAR = 2 // px per bar
const GAP = 1
const KEY_STEP = 0.005

type Props = {
  sampleId: string
  length: number // seconds
  start: number // 0..1 of the original sample
  end: number
  reverse: boolean
  onChange: (trim: { start: number; end: number }) => void
  /** What the marked part is called in the caption ("plays" for a trim, "loop" for the sampler's loop). */
  noun?: string
}

export function Waveform({ sampleId, length, start, end, reverse, onChange, noun = 'plays' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const [peaks, setPeaks] = useState<Float32Array | null>(null)
  const [width, setWidth] = useState(0)

  // In display terms: where playback begins (left) and ends (right).
  const left = reverse ? 1 - end : start
  const right = reverse ? 1 - start : end
  const setDisplay = (l: number, r: number) => {
    l = Math.max(0, Math.min(r - MIN_TRIM, l))
    r = Math.min(1, Math.max(l + MIN_TRIM, r))
    onChange(reverse ? { start: 1 - r, end: 1 - l } : { start: l, end: r })
  }

  useEffect(() => {
    let cancelled = false
    void samplePeaks(sampleId).then((p) => !cancelled && setPeaks(p))
    return () => {
      cancelled = true
    }
  }, [sampleId])

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Draw: one bar per few pixels, brighter inside the trim region.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !peaks || width === 0) return
    const dpr = devicePixelRatio
    const h = canvas.clientHeight
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const css = getComputedStyle(canvas)
    const on = css.getPropertyValue('--snd-color').trim() || '#fff'
    const off = css.getPropertyValue('--px-bg-2').trim()
    ctx.clearRect(0, 0, width, h)
    const bars = Math.floor(width / (BAR + GAP))
    for (let i = 0; i < bars; i++) {
      const pos = i / bars
      const src = reverse ? 1 - pos - 1 / bars : pos
      const peak = peaks[Math.min(peaks.length - 1, Math.max(0, Math.floor(src * peaks.length)))]
      const bh = Math.max(1, Math.round(peak * (h - 2)))
      ctx.fillStyle = pos >= left && pos < right ? on : off
      ctx.fillRect(i * (BAR + GAP), Math.round((h - bh) / 2), BAR, bh)
    }
  }, [peaks, width, left, right, reverse])

  const drag = (which: 'left' | 'right') => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const box = boxRef.current!.getBoundingClientRect()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    handle.focus()
    const move = (ev: PointerEvent) => {
      const pos = (ev.clientX - box.left) / box.width
      if (which === 'left') setDisplay(pos, right)
      else setDisplay(left, pos)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
  }

  const keys = (which: 'left' | 'right') => (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const step = dir * KEY_STEP * (e.shiftKey ? 10 : 1)
    if (which === 'left') setDisplay(left + step, right)
    else setDisplay(left, right + step)
  }

  const handle = (which: 'left' | 'right', pos: number, label: string) => (
    <div
      className={`wave-handle ${which}`}
      style={{ left: `${pos * 100}%` }}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos * 100)}
      aria-valuetext={formatDuration(pos * length)}
      title={`${label}: drag, or arrow keys (Shift for bigger steps)`}
      onPointerDown={drag(which)}
      onKeyDown={keys(which)}
    />
  )

  return (
    <div className="wave">
      <div className="wave-info">
        <span>
          {formatDuration(left * length)} - {formatDuration(right * length)}
        </span>
        <span className="hint">
          {noun} {formatDuration((right - left) * length)}
          {reverse && ', reversed'}
        </span>
      </div>
      <div className="wave-box" ref={boxRef}>
        <canvas ref={canvasRef} className="wave-canvas" aria-hidden />
        {!peaks && <span className="wave-loading hint">loading waveform...</span>}
        {handle('left', left, 'Playback start')}
        {handle('right', right, 'Playback end')}
      </div>
    </div>
  )
}
