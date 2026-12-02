/**
 * Step sequencer for one track: a column per step, one bar at a time. Synth
 * tracks show a row per pitch (one octave visible); drum tracks show a row
 * per kit sound, editable from the row labels.
 *
 * Click an empty step to add a note, click a note to remove it, drag right to
 * tie it across steps (synth only), right-click a note to cycle its velocity.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { addNote, cycleVelocity, noteCovering, noteStartingIn, pitchRange, removeNote, resizeNote, setLengthBars, setResolution, stepsPerBar, VELOCITY } from '../state/pattern'
import { BAR_TICKS, DRUM_VOICE_INFO, DRUM_VOICES, type DrumTrack, MAX_BARS, type StepResolution, TICKS_PER_STEP, trackLengthTicks } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { addRow, canAddRow, moveRow, removeRow, renameRow, setRowSource, setRowVolume, toggleRowMute } from '../state/tracks'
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

/** One grid row: a pitch on synth tracks, a kit sound on drum tracks. */
type Row = { pitch: number; label: string; black: boolean; rowId?: string; muted?: boolean }

export function Sequencer({ trackId }: { trackId: string }) {
  const { playing, position, preview } = useApp()
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  const [bar, setBar] = useState(0)
  const [base, setBase] = useState(48) // lowest visible pitch (C3)
  const [editingRow, setEditingRow] = useState<string | null>(null)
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
    preview(track.id, pitch, VELOCITY.normal)
  }

  const onCellMove = (e: ReactPointerEvent) => {
    const g = gesture.current
    if (!g || track.kind === 'drum') return // drum hits are one-shots: no ties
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

  const isDrum = track.kind === 'drum'
  const rows: Row[] = isDrum
    ? track.rows.map((r) => ({ pitch: r.note, label: r.name, black: false, rowId: r.id, muted: r.muted }))
    : Array.from({ length: 12 }, (_, i) => base + 11 - i).map((p) => ({ pitch: p, label: noteName(p), black: BLACK.has(p % 12) }))
  const range = pitchRange(track)
  const stepsPerBeat = steps / 4
  const rowTemplate = { gridTemplateRows: `repeat(${rows.length}, minmax(0, 1fr))` }
  const editRow = isDrum ? track.rows.find((r) => r.id === editingRow) : undefined

  return (
    <div className="seq" style={{ ['--seq-color' as string]: `var(--px-track-${track.color})` }}>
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
        {isDrum && (
          <button className="seq-btn" disabled={!canAddRow(track)} onClick={() => projectStore.set((p) => addRow(p, track.id))}>
            + ROW
          </button>
        )}
      </div>

      {isDrum && editRow && <DrumRowEditor kit={track} rowId={editRow.id} onClose={() => setEditingRow(null)} />}

      <div className="seq-body" onContextMenu={(e) => e.preventDefault()}>
        {!isDrum && (
          <button
            className={`seq-btn seq-oct-up${range && range.max > base + 11 ? ' has-more' : ''}`}
            title="Octave up (yellow: notes above)"
            onClick={() => setBase((b) => Math.min(MAX_OCTAVE_BASE, b + 12))}
          >
            ▲
          </button>
        )}
        <div className="seq-labels" style={rowTemplate}>
          {rows.map((r) =>
            isDrum ? (
              <button
                key={r.rowId}
                className={`seq-row-label${r.muted ? ' muted' : ''}${editingRow === r.rowId ? ' editing' : ''}`}
                title="Edit this row"
                onClick={() => setEditingRow((id) => (id === r.rowId ? null : r.rowId!))}
              >
                {r.label}
              </button>
            ) : (
              <span key={r.pitch} className={r.black ? 'black' : undefined}>
                {r.label}
              </span>
            ),
          )}
        </div>
        {!isDrum && (
          <button
            className={`seq-btn seq-oct-down${range && range.min < base ? ' has-more' : ''}`}
            title="Octave down (yellow: notes below)"
            onClick={() => setBase((b) => Math.max(MIN_OCTAVE_BASE, b - 12))}
          >
            ▼
          </button>
        )}
        <div
          className="seq-grid"
          ref={gridRef}
          style={{ gridTemplateColumns: `repeat(${steps}, 1fr)`, ...rowTemplate }}
          onPointerMove={onCellMove}
          onPointerUp={onCellUp}
          onPointerCancel={() => (gesture.current = null)}
        >
          {rows.map(({ pitch, label, black, muted }) =>
            Array.from({ length: steps }, (_, step) => {
              const tick = barStart + step * stepTicks
              const start = noteStartingIn(track, pitch, tick, tick + stepTicks)
              const tied = !start && noteCovering(track, pitch, tick)
              const cls = [
                'seq-cell',
                black && 'black',
                muted && 'muted',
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
                  aria-label={`${label} step ${step + 1}${start ? ' on' : ''}`}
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

/** Edits one kit row: name, sound, volume, mute, order, delete. */
function DrumRowEditor({ kit, rowId, onClose }: { kit: DrumTrack; rowId: string; onClose: () => void }) {
  const row = kit.rows.find((r) => r.id === rowId)
  if (!row) return null
  const index = kit.rows.indexOf(row)
  const set = projectStore.set
  return (
    <div className="seq-row-editor">
      <input
        key={row.id}
        className="px-input seq-row-name"
        defaultValue={row.name}
        maxLength={24}
        aria-label="Row name"
        onBlur={(e) => set((p) => renameRow(p, kit.id, row.id, e.target.value))}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <select
        className="px-select"
        aria-label="Sound"
        value={row.source.kind === 'builtin' ? row.source.voice : ''}
        onChange={(e) => {
          const voice = DRUM_VOICES.find((v) => v === e.target.value)
          if (voice) set((p) => setRowSource(p, kit.id, row.id, { kind: 'builtin', voice }))
        }}
      >
        {DRUM_VOICES.map((v) => (
          <option key={v} value={v}>
            {DRUM_VOICE_INFO[v].name}
          </option>
        ))}
      </select>
      <span className="seq-group" aria-label="Row volume">
        VOL
        <button className="seq-btn" title="Quieter" onClick={() => set((p) => setRowVolume(p, kit.id, row.id, row.volume - 0.1))}>
          -
        </button>
        <span className="seq-row-vol">{Math.round(row.volume * 100)}</span>
        <button className="seq-btn" title="Louder" onClick={() => set((p) => setRowVolume(p, kit.id, row.id, row.volume + 0.1))}>
          +
        </button>
      </span>
      <button className="seq-btn trk-toggle" aria-pressed={row.muted} title="Mute row" onClick={() => set((p) => toggleRowMute(p, kit.id, row.id))}>
        M
      </button>
      <button className="seq-btn" title="Move up" disabled={index === 0} onClick={() => set((p) => moveRow(p, kit.id, row.id, index - 1))}>
        ▲
      </button>
      <button
        className="seq-btn"
        title="Move down"
        disabled={index === kit.rows.length - 1}
        onClick={() => set((p) => moveRow(p, kit.id, row.id, index + 1))}
      >
        ▼
      </button>
      <button
        className="seq-btn"
        title={kit.rows.length <= 1 ? 'A kit needs at least one row' : 'Delete row and its notes'}
        disabled={kit.rows.length <= 1}
        onClick={() => {
          set((p) => removeRow(p, kit.id, row.id))
          onClose()
        }}
      >
        DEL
      </button>
      <button className="seq-btn" title="Close" onClick={onClose}>
        x
      </button>
    </div>
  )
}
