/**
 * Step sequencer for one track: a row per pitch (one octave visible), a
 * column per step, one bar at a time.
 *
 * Click an empty step to add a note, click a note to remove it, drag right to
 * tie it across steps, right-click a note to cycle its velocity.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { addNote, cycleVelocity, noteCovering, noteStartingIn, pitchRange, removeNote, resizeNote, setLengthBars, setResolution, stepsPerBar, VELOCITY } from '../state/pattern'
import { BAR_TICKS, MAX_BARS, type StepResolution, TICKS_PER_STEP, trackLengthTicks } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { onFrame } from './frameLoop'
import './sequencer.css'

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const BLACK = new Set([1, 3, 6, 8, 10])
const RESOLUTIONS: { value: StepResolution; label: string }[] = [
  { value: '8n', label: '8' },
  { value: '16n', label: '16' },
  { value: '8t', label: '8T' },
  { value: '16t', label: '16T' },
]
const MIN_OCTAVE_BASE = 0
const MAX_OCTAVE_BASE = 108

const noteName = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`
const velocityClass = (v: number) => (v >= VELOCITY.accent - 0.01 ? 'accent' : v <= VELOCITY.soft + 0.01 ? 'soft' : 'normal')

type Gesture = { pitch: number; startStep: number; noteId: string; existed: boolean; lastStep: number }

export function Sequencer({ trackId }: { trackId: string }) {
  const { playing, position, preview } = useApp()
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  const [bar, setBar] = useState(0)
  const [base, setBase] = useState(48) // lowest visible pitch (C3)
  const gridRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)

  const stepTicks = track ? TICKS_PER_STEP[track.resolution] : 0
  const steps = track ? stepsPerBar(track.resolution) : 0
  const viewBar = track ? Math.min(bar, track.lengthBars - 1) : 0

  // Playhead and "now playing" bar tab, moved per frame without re-rendering.
  useEffect(() => {
    const head = playheadRef.current
    if (!track || !head) return
    const clearTabs = () => tabsRef.current?.querySelectorAll('.playing').forEach((el) => el.classList.remove('playing'))
    if (!playing) {
      head.style.display = 'none'
      clearTabs()
      return
    }
    return onFrame(() => {
      const tick = position() % trackLengthTicks(track)
      const playingBar = Math.floor(tick / BAR_TICKS)
      const step = Math.floor((tick % BAR_TICKS) / stepTicks)
      head.style.display = playingBar === viewBar ? 'block' : 'none'
      head.style.left = `${(step * 100) / steps}%`
      head.style.width = `${100 / steps}%`
      clearTabs()
      tabsRef.current?.querySelector(`[data-bar="${playingBar}"]`)?.classList.add('playing')
    })
  }, [playing, position, track, viewBar, stepTicks, steps])

  if (!track) return <p className="hint">This track no longer exists.</p>

  const update = (fn: Parameters<typeof projectStore.updateTrack>[1]) => projectStore.updateTrack(track.id, fn)
  const barStart = viewBar * BAR_TICKS
  const stepAt = (clientX: number) => {
    const r = gridRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(steps - 1, Math.floor(((clientX - r.left) / r.width) * steps)))
  }

  const onCellDown = (e: ReactPointerEvent, pitch: number, step: number) => {
    const tick = barStart + step * stepTicks
    const existing = noteStartingIn(track, pitch, tick, tick + stepTicks)
    if (e.button === 2) {
      if (existing) update((t) => cycleVelocity(t, existing.id))
      return
    }
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (existing) {
      gesture.current = { pitch, startStep: step, noteId: existing.id, existed: true, lastStep: step }
      return
    }
    let added = ''
    update((t) => {
      const next = addNote(t, pitch, tick, stepTicks)
      added = noteStartingIn(next, pitch, tick, tick + stepTicks)!.id
      return next
    })
    gesture.current = { pitch, startStep: step, noteId: added, existed: false, lastStep: step }
    preview(pitch, VELOCITY.normal)
  }

  const onCellMove = (e: ReactPointerEvent) => {
    const g = gesture.current
    if (!g) return
    const step = Math.max(g.startStep, stepAt(e.clientX))
    if (step === g.lastStep) return
    g.lastStep = step
    // Drag right to tie the note across steps (within this bar).
    update((t) => {
      const next = resizeNote(t, g.noteId, (step - g.startStep + 1) * stepTicks)
      const start = barStart + g.startStep * stepTicks
      g.noteId = noteStartingIn(next, g.pitch, start, start + stepTicks)?.id ?? g.noteId
      return next
    })
  }

  const onCellUp = () => {
    const g = gesture.current
    gesture.current = null
    // A plain click on an existing note removes it.
    if (g?.existed && g.lastStep === g.startStep) update((t) => removeNote(t, g.noteId))
  }

  const pitches = Array.from({ length: 12 }, (_, i) => base + 11 - i) // high at the top
  const range = pitchRange(track)
  const stepsPerBeat = steps / 4

  return (
    <div className="seq">
      <div className="seq-toolbar">
        <span className="seq-group" role="group" aria-label="Step resolution">
          {RESOLUTIONS.map((r) => (
            <button
              key={r.value}
              className="seq-btn"
              aria-pressed={track.resolution === r.value}
              onClick={() => update((t) => setResolution(t, r.value))}
            >
              {r.label}
            </button>
          ))}
        </span>
        <span className="seq-group" role="group" aria-label="Pattern length in bars">
          LEN
          {Array.from({ length: MAX_BARS }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              className="seq-btn"
              aria-pressed={track.lengthBars === n}
              onClick={() => update((t) => setLengthBars(t, n))}
            >
              {n}
            </button>
          ))}
        </span>
        {track.lengthBars > 1 && (
          <span className="seq-group" ref={tabsRef} role="tablist" aria-label="Bar shown">
            BAR
            {Array.from({ length: track.lengthBars }, (_, i) => (
              <button key={i} role="tab" data-bar={i} className="seq-btn" aria-selected={viewBar === i} onClick={() => setBar(i)}>
                {i + 1}
              </button>
            ))}
          </span>
        )}
      </div>

      <div className="seq-body" onContextMenu={(e) => e.preventDefault()}>
        <button
            className={`seq-btn seq-oct-up${range && range.max > base + 11 ? ' has-more' : ''}`}
            title="Octave up (yellow: notes above)"
            onClick={() => setBase((b) => Math.min(MAX_OCTAVE_BASE, b + 12))}
          >
            ▲
          </button>
          <div className="seq-labels">
            {pitches.map((p) => (
              <span key={p} className={BLACK.has(p % 12) ? 'black' : undefined}>
                {noteName(p)}
              </span>
            ))}
          </div>
          <button
            className={`seq-btn seq-oct-down${range && range.min < base ? ' has-more' : ''}`}
            title="Octave down (yellow: notes below)"
            onClick={() => setBase((b) => Math.max(MIN_OCTAVE_BASE, b - 12))}
          >
            ▼
          </button>
        <div
          className="seq-grid"
          ref={gridRef}
          style={{ gridTemplateColumns: `repeat(${steps}, 1fr)` }}
          onPointerMove={onCellMove}
          onPointerUp={onCellUp}
          onPointerCancel={() => (gesture.current = null)}
        >
          {pitches.map((pitch) =>
            Array.from({ length: steps }, (_, step) => {
              const tick = barStart + step * stepTicks
              const start = noteStartingIn(track, pitch, tick, tick + stepTicks)
              const tied = !start && noteCovering(track, pitch, tick)
              const cls = [
                'seq-cell',
                BLACK.has(pitch % 12) && 'black',
                step % stepsPerBeat === 0 && 'beat',
                start && `on ${velocityClass(start.velocity)}`,
                tied && 'tie',
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <div
                  key={`${pitch}-${step}`}
                  className={cls}
                  onPointerDown={(e) => onCellDown(e, pitch, step)}
                  aria-label={`${noteName(pitch)} step ${step + 1}${start ? ' on' : ''}`}
                />
              )
            }),
          )}
          <div className="seq-playhead" ref={playheadRef} aria-hidden />
        </div>
      </div>
    </div>
  )
}
