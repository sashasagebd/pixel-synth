/**
 * Step sequencer for one track: a column per step, one bar at a time. Synth
 * tracks show a row per pitch (one octave visible); drum tracks show a row
 * per kit sound, editable from the row labels.
 *
 * Click an empty step to add a note, click a note to remove it, drag right to
 * tie it across steps (synth only), right-click a note to cycle its velocity.
 * On mono synth tracks, the SLIDE tool makes clicks toggle a note's slide
 * (glide into the next note) instead.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { useNoteRec } from '../app/useNoteRec'
import { clearPattern, shiftPattern, transposePattern } from '../state/noteEdit'
import { placeNote } from '../state/noteRecording'
import { addNote, cycleVelocity, duplicatePattern, nextEmptyPattern, patternName, setPatternName, noteCovering, noteStartingIn, patternHasNotes, pitchRange, removeNote, resizeNote, selectPattern, setLengthBars, setResolution, stepsPerBar, toggleSlide, VELOCITY } from '../state/pattern'
import { monoHidden } from '../audio/mono'
import { BAR_TICKS, DRUM_VOICE_INFO, DRUM_VOICES, type DrumRow, type DrumSource, type DrumTrack, MAX_PATTERN_NAME, MAX_PATTERNS, patternLetter, type StepResolution, TICKS_PER_STEP, trackLengthTicks } from '../state/project'
import { clipAt } from '../state/song'
import { projectStore, useProject, useReveal } from '../state/projectStore'
import { addRow, canAddRow, moveRow, removeRow, renameRow, setRowSampleOptions, setRowSource, setRowVolume, toggleRowMute } from '../state/tracks'
import { type ParamSpec } from '../state/sound'
import { sampleLibrary, useSamples } from '../samples/library'
import { hasFiles, importFiles } from '../samples/import'
import { Knob } from './Knob'
import { LengthControl } from './LengthControl'
import { Waveform } from './Waveform'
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
const BAR_PAGE = 8 // BAR tabs shown at once; ◀ ▶ page through longer patterns
const MIN_OCTAVE_BASE = 0
const MAX_OCTAVE_BASE = 108

const noteName = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`
const velocityClass = (v: number) => (v >= VELOCITY.accent - 0.01 ? 'accent' : v <= VELOCITY.soft + 0.01 ? 'soft' : 'normal')

type Gesture = { pitch: number; startStep: number; noteId: string; existed: boolean; lastStep: number }

/** One grid row: a pitch on synth tracks, a kit sound on drum tracks. */
type Row = { pitch: number; label: string; black: boolean; rowId?: string; muted?: boolean; missing?: boolean }

export function Sequencer({ trackId }: { trackId: string }) {
  const { playing, position, preview, noteRec } = useApp()
  const recording = useNoteRec(noteRec) === 'recording'
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  const song = useProject((p) => p.song)
  const [bar, setBar] = useState(0)
  const [base, setBase] = useState(48) // lowest visible pitch (C3)
  const [editingRow, setEditingRow] = useState<string | null>(null)
  const [dropRow, setDropRow] = useState<string | null>(null)
  const [dropError, setDropError] = useState<string | null>(null)
  const [slideTool, setSlideTool] = useState(false)
  const [naming, setNaming] = useState<number | null>(null) // pattern being named
  const samples = useSamples()
  const gridRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)

  const stepTicks = track ? TICKS_PER_STEP[track.resolution] : 0
  const steps = track ? stepsPerBar(track.resolution) : 0
  const viewBar = track ? Math.min(bar, track.lengthBars - 1) : 0
  const page = Math.floor(viewBar / BAR_PAGE)
  const pages = track ? Math.ceil(track.lengthBars / BAR_PAGE) : 1

  // After an undo or redo on this track, show the bar and octave it changed, once
  // per undo (adjusted while rendering, as React suggests for state that follows a prop).
  const reveal = useReveal()
  const [seenReveal, setSeenReveal] = useState(reveal?.n ?? 0)
  if (reveal && reveal.n > seenReveal && reveal.trackId === trackId) {
    setSeenReveal(reveal.n)
    if (reveal.bar !== undefined) setBar(reveal.bar)
    const p = reveal.pitch
    if (p !== undefined && track?.kind === 'synth' && (p < base || p >= base + 12)) {
      setBase(Math.max(MIN_OCTAVE_BASE, Math.min(MAX_OCTAVE_BASE, p - (p % 12))))
    }
  }

  // Recording (Milestone 15): notes being held show live where they'll land,
  // growing until they're released and written. Drawn per frame, not stored.
  useEffect(() => {
    const grid = gridRef.current
    if (!recording || !noteRec || !track || !grid) return
    let marked: Element[] = []
    const clear = () => {
      for (const el of marked) el.classList.remove('rec-live')
      marked = []
    }
    const off = onFrame(() => {
      clear()
      const now = noteRec.heard()
      const swing = projectStore.get().swing
      for (const n of noteRec.live()) {
        if (n.trackId !== track.id) continue
        const at = placeNote(track, swing, n.pitch, n.start, Math.max(now, n.start))
        if (!at) continue
        for (let t = at.pos; t < at.pos + at.duration; t += stepTicks) {
          if (Math.floor(t / BAR_TICKS) !== viewBar) continue
          const el = grid.querySelector(`[data-cell="${n.pitch}:${Math.round((t % BAR_TICKS) / stepTicks)}"]`)
          if (el) {
            el.classList.add('rec-live')
            marked.push(el)
          }
        }
      }
    })
    return () => {
      off()
      clear()
    }
  }, [recording, noteRec, track, viewBar, stepTicks])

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
      // SONG mode: follow the clip playing on this track, if it uses the pattern shown here.
      let tick = position() % trackLengthTicks(track)
      if (song.mode === 'song') {
        const clip = clipAt(song, track.id, position())
        if (!clip || clip.pattern !== track.pattern) {
          head.style.display = 'none'
          clearTabs()
          return
        }
        tick = (position() - clip.startBar * BAR_TICKS) % trackLengthTicks(track)
      }
      const playingBar = Math.floor(tick / BAR_TICKS)
      const step = Math.floor((tick % BAR_TICKS) / stepTicks)
      head.style.display = playingBar === viewBar ? 'block' : 'none'
      head.style.left = `${(step * 100) / steps}%`
      head.style.width = `${100 / steps}%`
      clearTabs()
      // On another page of tabs: mark the arrow towards it.
      const tabs = tabsRef.current
      const tab = tabs?.querySelector(`[data-bar="${playingBar}"]`) ?? tabs?.querySelector(playingBar < viewBar ? '[data-dir="prev"]' : '[data-dir="next"]')
      tab?.classList.add('playing')
    })
  }, [playing, position, track, song, viewBar, stepTicks, steps])

  if (!track) return <p className="hint">This track no longer exists.</p>
  if (track.kind === 'input') return <p className="hint">The live input has no sequencer. Pick another track above, or open its Sound window.</p>

  const update = (fn: Parameters<typeof projectStore.updateTrack>[1]) => projectStore.updateTrack(track.id, fn)
  const barStart = viewBar * BAR_TICKS
  const stepAt = (clientX: number) => {
    const r = gridRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(steps - 1, Math.floor(((clientX - r.left) / r.width) * steps)))
  }

  const mono = track.kind === 'synth' && track.synth.mono
  const slideMode = slideTool && mono // the tool only exists on mono tracks

  const onCellDown = (e: ReactPointerEvent, pitch: number, step: number) => {
    const tick = barStart + step * stepTicks
    const existing = noteStartingIn(track, pitch, tick, tick + stepTicks)
    if (slideMode) {
      // SLIDE tool: toggle the slide of the note on (or tied through) this step; empty steps do nothing.
      const note = existing ?? noteCovering(track, pitch, tick)
      if (e.button === 0 && note) update((t) => toggleSlide(t, note.id))
      return
    }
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
    if (!g) return
    // Drum hits are one-shots, except gated sample rows, which can be tied to ring longer.
    if (track.kind === 'drum' && !track.rows.find((r) => r.note === g.pitch)?.gate) return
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
    ? track.rows.map((r) => ({
        pitch: r.note,
        label: r.name,
        black: false,
        rowId: r.id,
        muted: r.muted,
        missing: r.source.kind === 'sample' && !samples.some((x) => x.id === (r.source as { sampleId: string }).sampleId),
      }))
    : Array.from({ length: 12 }, (_, i) => base + 11 - i).map((p) => ({ pitch: p, label: noteName(p), black: BLACK.has(p % 12) }))
  const range = pitchRange(track)
  const hidden = monoHidden(track) // lower notes of a chord step on a mono track
  const stepsPerBeat = steps / 4
  // Rows share the space but never get too thin to click; the window scrolls instead.
  const rowTemplate = { gridTemplateRows: `repeat(${rows.length}, minmax(var(--seq-row-min), 1fr))` }
  const editRow = isDrum ? track.rows.find((r) => r.id === editingRow) : undefined

  return (
    <div className="seq" style={{ ['--seq-color' as string]: `var(--px-track-${track.color})` }}>
      <div className="seq-toolbar">
        <span className="seq-group seq-patterns" role="group" aria-label="Pattern">
          PAT
          {Array.from({ length: MAX_PATTERNS }, (_, i) => (
            <button
              key={i}
              className={`seq-btn seq-pat${patternHasNotes(track, i) ? ' used' : ''}`}
              aria-pressed={track.pattern === i}
              title={`Pattern ${patternLetter(i)}${patternName(track, i) ? `: ${patternName(track, i)}` : ''}${patternHasNotes(track, i) ? '' : ' (empty)'} (double-click to name)`}
              onClick={() => update((t) => selectPattern(t, i))}
              onDoubleClick={() => setNaming(i)}
            >
              {patternLetter(i)}
            </button>
          ))}
          <button
            className="seq-btn"
            disabled={nextEmptyPattern(track) < 0}
            title={nextEmptyPattern(track) < 0 ? 'All 16 patterns are in use' : `Duplicate: copy this pattern to ${patternLetter(nextEmptyPattern(track))} and edit the copy`}
            onClick={() => update(duplicatePattern)}
          >
            DUP
          </button>
          {naming !== null ? (
            <input
              className="px-input seq-pat-input"
              autoFocus
              maxLength={MAX_PATTERN_NAME}
              defaultValue={patternName(track, naming)}
              placeholder={`NAME ${patternLetter(naming)}`}
              aria-label={`Name of pattern ${patternLetter(naming)}`}
              onBlur={(e) => {
                const i = naming
                setNaming(null)
                if (e.target.value.trim() !== patternName(track, i)) update((t) => setPatternName(t, i, e.target.value))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  e.currentTarget.value = patternName(track, naming)
                  e.currentTarget.blur()
                }
              }}
            />
          ) : (
            <button className="seq-pat-name" title="Name this pattern (shown on song clips)" onClick={() => setNaming(track.pattern)}>
              {patternName(track, track.pattern) || 'NAME...'}
            </button>
          )}
        </span>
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
        <LengthControl bars={track.lengthBars} onChange={(n) => update((t) => setLengthBars(t, n))} />
        {track.lengthBars > 1 && (
          // One bar on screen; its tabs come in pages (Milestone 21: long patterns).
          <span className="seq-group" ref={tabsRef} role="tablist" aria-label="Bar shown">
            BAR
            {pages > 1 && (
              <button className="seq-btn" data-dir="prev" disabled={page === 0} aria-label="Earlier bars" title="Earlier bars" onClick={() => setBar((page - 1) * BAR_PAGE)}>
                ◀
              </button>
            )}
            {Array.from({ length: Math.min(BAR_PAGE, track.lengthBars - page * BAR_PAGE) }, (_, k) => {
              const i = page * BAR_PAGE + k
              return (
                <button key={i} role="tab" data-bar={i} className="seq-btn" aria-selected={viewBar === i} onClick={() => setBar(i)}>
                  {i + 1}
                </button>
              )
            })}
            {pages > 1 && (
              <button className="seq-btn" data-dir="next" disabled={page >= pages - 1} aria-label="Later bars" title="Later bars" onClick={() => setBar((page + 1) * BAR_PAGE)}>
                ▶
              </button>
            )}
          </span>
        )}
        <span className="seq-group" role="group" aria-label="Move the whole pattern">
          MOVE
          <button className="seq-btn" title="Shift the whole pattern a step earlier (wraps around)" onClick={() => projectStore.updateTrack(track.id, (t) => shiftPattern(t, -stepTicks), `SHIFT (${track.name.toUpperCase()})`)}>
            ◀
          </button>
          <button className="seq-btn" title="Shift the whole pattern a step later (wraps around)" onClick={() => projectStore.updateTrack(track.id, (t) => shiftPattern(t, stepTicks), `SHIFT (${track.name.toUpperCase()})`)}>
            ▶
          </button>
        </span>
        {!isDrum && (
          <span className="seq-group" role="group" aria-label="Transpose the whole pattern">
            PITCH
            {[-12, -1, 1, 12].map((d) => (
              <button key={d} className="seq-btn" title={`Transpose the whole pattern ${Math.abs(d) === 12 ? 'an octave' : 'a semitone'} ${d > 0 ? 'up' : 'down'}`} onClick={() => projectStore.updateTrack(track.id, (t) => transposePattern(t, d), `TRANSPOSE (${track.name.toUpperCase()})`)}>
                {d > 0 ? `+${d}` : d}
              </button>
            ))}
          </span>
        )}
        <button className="seq-btn" disabled={track.notes.length === 0} title="Remove every note from this pattern (Ctrl+Z brings them back)" onClick={() => projectStore.updateTrack(track.id, clearPattern, `CLEAR (${track.name.toUpperCase()})`)}>
          CLEAR
        </button>
        {isDrum && (
          <button className="seq-btn" disabled={!canAddRow(track)} onClick={() => projectStore.set((p) => addRow(p, track.id))}>
            + ROW
          </button>
        )}
        {mono && (
          <button
            className="seq-btn seq-slide-tool"
            aria-pressed={slideMode}
            title={slideMode ? 'SLIDE is on: click notes to glide them into the next note. Click here to edit notes again.' : 'Mark notes that glide into the next note'}
            onClick={() => setSlideTool(!slideTool)}
          >
            SLIDE
          </button>
        )}
      </div>
      {slideMode && <p className="hint seq-slide-hint">Click a note to make it glide into the next one. Click SLIDE again to add and remove notes.</p>}

      {dropError && (
        <p className="seq-drop-error" role="status" onClick={() => setDropError(null)}>
          {dropError}
        </p>
      )}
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
                className={`seq-row-label${r.muted ? ' muted' : ''}${editingRow === r.rowId ? ' editing' : ''}${dropRow === r.rowId ? ' drop' : ''}${r.missing ? ' missing' : ''}`}
                title={r.missing ? 'Sample missing: click to pick another sound' : 'Edit this row (or drop an audio file here)'}
                onClick={() => setEditingRow((id) => (id === r.rowId ? null : r.rowId!))}
                onDragOver={(e) => {
                  if (!hasFiles(e)) return
                  e.preventDefault()
                  setDropRow(r.rowId!)
                }}
                onDragLeave={() => setDropRow(null)}
                onDrop={async (e) => {
                  if (!hasFiles(e)) return
                  e.preventDefault()
                  setDropRow(null)
                  // Import the first file and put it on this row.
                  const { added, errors } = await importFiles([...e.dataTransfer.files].slice(0, 1))
                  setDropError(errors[0] ?? null)
                  if (added[0]) {
                    projectStore.set((p) => assignSound(p, track.id, r.rowId!, { kind: 'sample', sampleId: added[0].id }))
                  }
                }}
              >
                {r.missing ? `? ${r.label}` : r.label}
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
          className={`seq-grid${slideMode ? ' slide-mode' : ''}`}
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
              const note = start || tied || undefined
              const cls = [
                'seq-cell',
                black && 'black',
                muted && 'muted',
                step % stepsPerBeat === 0 && 'beat',
                start && `on ${velocityClass(start.velocity)}`,
                start && start.startTick !== tick && 'offgrid',
                tied && 'tie',
                start && start.slide && (mono ? 'slide' : 'slide ignored'),
                note && hidden.has(note.id) && 'mono-hidden',
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <div
                  key={`${pitch}-${step}`}
                  className={cls}
                  data-cell={`${pitch}:${step}`}
                  onPointerDown={(e) => onCellDown(e, pitch, step)}
                  aria-label={`${label} step ${step + 1}${start ? ' on' : ''}${start?.slide ? ', slides' : ''}`}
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
/** Select value for a sound: "b:kick" or "s:<sampleId>". */
const soundValue = (s: DrumSource) => (s.kind === 'builtin' ? `b:${s.voice}` : `s:${s.sampleId}`)

function parseSoundValue(v: string): DrumSource | null {
  if (v.startsWith('s:')) return { kind: 'sample', sampleId: v.slice(2) }
  const voice = DRUM_VOICES.find((x) => `b:${x}` === v)
  return voice ? { kind: 'builtin', voice } : null
}

/** The name a row would have by default for a sound. */
function soundName(s: DrumSource): string | undefined {
  return s.kind === 'builtin' ? DRUM_VOICE_INFO[s.voice].name : sampleLibrary.find(s.sampleId)?.name
}

/**
 * Puts a sound on a row. If the row still had its old sound's default name,
 * it takes the new sound's name; a name the user typed is kept.
 */
function assignSound(p: Parameters<typeof setRowSource>[0], trackId: string, rowId: string, source: DrumSource) {
  const kit = p.tracks.find((t) => t.id === trackId)
  const row = kit?.kind === 'drum' ? kit.rows.find((r) => r.id === rowId) : undefined
  let next = setRowSource(p, trackId, rowId, source)
  const newName = soundName(source)
  if (row && newName && row.name === soundName(row.source)) next = renameRow(next, trackId, rowId, newName)
  return next
}

const TUNE: ParamSpec = { label: 'TUNE', min: -12, max: 12, default: 0, scale: 'linear', step: 1, format: (v) => (v > 0 ? `+${v}` : `${v}`) }

function SampleOptions({ kit, row, sampleId, length }: { kit: DrumTrack; row: DrumRow; sampleId: string; length: number }) {
  const set = (opts: Parameters<typeof setRowSampleOptions>[3]) => projectStore.set((p) => setRowSampleOptions(p, kit.id, row.id, opts))
  return (
    <div className="seq-sample-opts">
      <Waveform sampleId={sampleId} length={length} start={row.start} end={row.end} reverse={row.reverse} onChange={set} />
      <div className="seq-sample-controls">
        <Knob spec={TUNE} value={row.tune} onChange={(tune) => set({ tune })} />
        <button className="seq-btn" aria-pressed={row.reverse} title="Play backwards" onClick={() => set({ reverse: !row.reverse })}>
          REV
        </button>
        <button
          className="seq-btn"
          aria-pressed={row.gate}
          title={row.gate ? 'Gate: stops when the step ends (drag across steps to hold longer)' : 'One-shot: plays to the end. Click for gate.'}
          onClick={() => set({ gate: !row.gate })}
        >
          {row.gate ? 'GATE' : 'ONE-SHOT'}
        </button>
        <button className="seq-btn" title="Reset trim" disabled={row.start === 0 && row.end === 1} onClick={() => set({ start: 0, end: 1 })}>
          RESET TRIM
        </button>
      </div>
    </div>
  )
}

function DrumRowEditor({ kit, rowId, onClose }: { kit: DrumTrack; rowId: string; onClose: () => void }) {
  const samples = useSamples()
  const row = kit.rows.find((r) => r.id === rowId)
  if (!row) return null
  const index = kit.rows.indexOf(row)
  const set = projectStore.set
  const sample = row.source.kind === 'sample' ? samples.find((x) => x.id === (row.source as { sampleId: string }).sampleId) : undefined
  const missing = row.source.kind === 'sample' && !sample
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
        value={soundValue(row.source)}
        onChange={(e) => {
          const source = parseSoundValue(e.target.value)
          if (source) set((p) => assignSound(p, kit.id, row.id, source))
        }}
      >
        <optgroup label="Built-in">
          {DRUM_VOICES.map((v) => (
            <option key={v} value={`b:${v}`}>
              {DRUM_VOICE_INFO[v].name}
            </option>
          ))}
        </optgroup>
        <optgroup label="Samples">
          {samples.map((x) => (
            <option key={x.id} value={`s:${x.id}`}>
              {x.name}
            </option>
          ))}
          {missing && <option value={soundValue(row.source)}>(missing)</option>}
          {samples.length === 0 && (
            <option value="" disabled>
              (import in the Samples window)
            </option>
          )}
        </optgroup>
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
      {sample && <SampleOptions kit={kit} row={row} sampleId={sample.id} length={sample.duration} />}
    </div>
  )
}
