/**
 * Piano roll for synth tracks (Milestone 17): the current pattern's notes on
 * a time grid across the full pitch range, with free timing when SNAP is OFF.
 * The same notes as the step grid. Loaded on demand.
 *
 * Editing without tools: click empty space to draw, drag a note to move it,
 * drag its right edge to resize, right-click to delete, Shift-drag to select
 * several. A velocity lane runs along the bottom.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { useNoteRec } from '../app/useNoteRec'
import { monoHidden } from '../audio/mono'
import { clearPattern, copyNotes, deleteNotes, drawNote, duplicateNotes, moveNotes, pasteNotes, notesInBox, resizeNotes, setVelocities, type Snap, snapFloor, snapRound, snapTicks } from '../state/noteEdit'
import { placeNote } from '../state/noteRecording'
import { clipboard } from '../state/clipboard'
import { setLengthBars, toggleSlide, VELOCITY } from '../state/pattern'
import { BAR_TICKS, MAX_BARS, type NoteEvent, patternLetter, PPQ, TICKS_PER_STEP, trackLengthTicks, type SynthTrack, type Track } from '../state/project'
import { projectStore, useProject, useReveal } from '../state/projectStore'
import { clipAt } from '../state/song'
import { onFrame } from './frameLoop'
import { LengthControl } from './LengthControl'
import './pianoroll.css'

const ROW_H = 16 // px per pitch: one line of the 16px font
const KEYS_W = 48
const RULER_H = 20
const VEL_H = 48
const PITCHES = 128
const EDGE_PX = 5 // grab a note this close to its right end to resize it
const ZOOMS = [6, 8, 12, 16, 24, 32] // px per 16th note
const DEFAULT_ZOOM = 3
const EXTRA_BARS = 4 // empty bars shown after the pattern, to draw into
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const BLACK = new Set([1, 3, 6, 8, 10])
const noteName = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`
const velocityClass = (v: number) => (v >= VELOCITY.accent - 0.01 ? 'accent' : v <= VELOCITY.soft + 0.01 ? 'soft' : 'normal')
const SNAPS: { value: Snap; label: string }[] = [
  { value: 'step', label: 'STEP' },
  { value: 'beat', label: 'BEAT' },
  { value: 'off', label: 'OFF' },
]

type Drag =
  | { kind: 'move'; original: NoteEvent[]; ids: Set<string>; x0: number; y0: number; anchor: NoteEvent; lastPitch: number }
  | { kind: 'resize'; original: NoteEvent[]; ids: Set<string>; x0: number; anchor: NoteEvent }
  | { kind: 'box'; tick0: number; pitch0: number; add: Set<string> }
  | { kind: 'vel'; ids: Set<string> }

export function PianoRoll({ trackId }: { trackId: string }) {
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  if (!track) return <p className="hint">This track no longer exists.</p>
  if (track.kind !== 'synth') return <p className="hint">The piano roll is for synth tracks. Pick one in the title bar (kits use the sequencer).</p>
  return <Roll track={track} />
}

function Roll({ track }: { track: SynthTrack }) {
  const { playing, position, preview, noteRec } = useApp()
  const song = useProject((p) => p.song)
  const recording = useNoteRec(noteRec) === 'recording'
  const [snap, setSnap] = useState<Snap>('step')
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [slideTool, setSlideTool] = useState(false)
  const [lastLen, setLastLen] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  const ppt = ZOOMS[zoom] / (PPQ / 4) // px per tick
  const len = trackLengthTicks(track)
  // Room after the pattern to draw into: a note there lengthens it (Milestone 21).
  const viewBars = Math.min(MAX_BARS, track.lengthBars + EXTRA_BARS)
  const viewLen = viewBars * BAR_TICKS
  const width = Math.round(viewLen * ppt)
  const grid = snapTicks(track, snap)
  const step = TICKS_PER_STEP[track.resolution]
  const mono = track.synth.mono
  const hidden = useMemo(() => monoHidden(track), [track])
  const notes = track.notes.filter((n) => n.startTick < len)
  const update = (fn: (t: Track) => Track) => projectStore.updateTrack(track.id, fn)

  // Open on the pattern's notes (or around middle C), once per track.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const pitches = projectStore.get().tracks.find((t) => t.id === track.id)?.notes.map((n) => n.pitch) ?? []
    const centre = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60
    el.scrollTop = RULER_H + (127 - centre) * ROW_H - el.clientHeight / 2
  }, [track.id])

  // After an undo or redo on this track, scroll to where it changed (once per undo).
  const reveal = useReveal()
  const applied = useRef(reveal?.n ?? 0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !reveal || reveal.n <= applied.current || reveal.trackId !== track.id) return
    applied.current = reveal.n
    if (reveal.pitch !== undefined) {
      const y = RULER_H + (127 - reveal.pitch) * ROW_H
      if (y < el.scrollTop + RULER_H || y > el.scrollTop + el.clientHeight - VEL_H - ROW_H) el.scrollTop = y - el.clientHeight / 2
    }
    if (reveal.bar !== undefined) {
      const x = reveal.bar * BAR_TICKS * ppt
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - KEYS_W) el.scrollLeft = x
    }
  }, [reveal, track.id, ppt])

  // Playhead, moved per frame without re-rendering.
  useEffect(() => {
    const head = headRef.current
    if (!head) return
    if (!playing) {
      head.style.display = 'none'
      return
    }
    return onFrame(() => {
      let tick = position() % len
      if (song.mode === 'song') {
        const clip = clipAt(song, track.id, position())
        if (!clip || clip.pattern !== track.pattern) {
          head.style.display = 'none'
          return
        }
        tick = (position() - clip.startBar * BAR_TICKS) % len
      }
      head.style.display = 'block'
      head.style.left = `${tick * ppt}px`
    })
  }, [playing, position, song, track.id, track.pattern, len, ppt])

  // Notes being recorded, still held: outlined where they'll land, growing until released.
  useEffect(() => {
    const layer = liveRef.current
    if (!recording || !noteRec || !layer) return
    const off = onFrame(() => {
      const t = projectStore.get().tracks.find((x) => x.id === track.id)
      const now = noteRec.heard()
      const boxes: string[] = []
      for (const n of noteRec.live()) {
        if (n.trackId !== track.id || !t) continue
        const at = placeNote(t, projectStore.get().swing, n.pitch, n.start, Math.max(now, n.start))
        if (at) boxes.push(`${at.pos * ppt},${(127 - n.pitch) * ROW_H},${Math.max(2, at.duration * ppt)}`)
      }
      const key = boxes.join(';')
      if (layer.dataset.key === key) return
      layer.dataset.key = key
      layer.replaceChildren(
        ...boxes.map((b) => {
          const [x, y, w] = b.split(',').map(Number)
          const el = document.createElement('div')
          el.className = 'pr-live'
          Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` })
          return el
        }),
      )
    })
    return () => {
      off()
      layer.replaceChildren()
      delete layer.dataset.key
    }
  }, [recording, noteRec, track.id, ppt])

  // --- Pointer editing on the grid ---

  const at = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    return { x, y, tick: Math.max(0, Math.min(viewLen - 1, x / ppt)), pitch: Math.max(0, Math.min(127, 127 - Math.floor(y / ROW_H))) }
  }
  const noteOf = (target: EventTarget) => {
    const id = (target as HTMLElement).closest<HTMLElement>('[data-note]')?.dataset.note
    return id ? projectStore.get().tracks.find((t) => t.id === track.id)?.notes.find((n) => n.id === id) : undefined
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    scrollRef.current?.focus({ preventScroll: true })
    const p = at(e)
    const note = noteOf(e.target)
    if (e.button === 2) {
      if (note) {
        const ids = selected.has(note.id) ? new Set(selected) : new Set([note.id])
        update((t) => deleteNotes(t, ids))
        setSelected(new Set())
      }
      return
    }
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (note) {
      if (slideTool && mono) return update((t) => toggleSlide(t, note.id))
      if (e.shiftKey) {
        const next = new Set(selected)
        if (next.has(note.id)) next.delete(note.id)
        else next.add(note.id)
        return setSelected(next)
      }
      const ids = selected.has(note.id) ? new Set(selected) : new Set([note.id])
      setSelected(ids)
      const original = projectStore.get().tracks.find((t) => t.id === track.id)!.notes
      const right = (note.startTick + note.durationTicks) * ppt
      if (right - p.x <= EDGE_PX) drag.current = { kind: 'resize', original, ids, x0: p.x, anchor: note }
      else {
        drag.current = { kind: 'move', original, ids, x0: p.x, y0: p.y, anchor: note, lastPitch: note.pitch }
        preview(track.id, note.pitch, note.velocity)
      }
      return
    }
    if (e.shiftKey) {
      drag.current = { kind: 'box', tick0: p.tick, pitch0: p.pitch, add: new Set(selected) }
      setBox({ x: p.x, y: p.y, w: 0, h: 0 })
      return
    }
    // Empty space: draw a note there, then keep dragging to move it.
    const start = grid > 1 ? snapFloor(p.tick, grid) : Math.round(p.tick)
    let id = ''
    update((t) => {
      const r = drawNote(t, p.pitch, start, lastLen ?? step)
      id = r.id
      return r.track
    })
    const t = projectStore.get().tracks.find((x) => x.id === track.id)!
    const drawn = t.notes.find((n) => n.id === id)
    if (!drawn) return
    setSelected(new Set([id]))
    drag.current = { kind: 'move', original: t.notes, ids: new Set([id]), x0: p.x, y0: p.y, anchor: drawn, lastPitch: drawn.pitch }
    preview(track.id, drawn.pitch, drawn.velocity)
  }

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const p = at(e)
    if (d.kind === 'move') {
      const raw = d.anchor.startTick + (p.x - d.x0) / ppt
      const dTick = (grid > 1 ? snapRound(raw, grid) : Math.round(raw)) - d.anchor.startTick
      const dPitch = Math.round((d.y0 - p.y) / ROW_H)
      update((t) => moveNotes(t, d.original, d.ids, dTick, dPitch, grid))
      const pitch = Math.max(0, Math.min(127, d.anchor.pitch + dPitch))
      if (pitch !== d.lastPitch && d.ids.size === 1) preview(track.id, pitch, d.anchor.velocity)
      d.lastPitch = pitch
    } else if (d.kind === 'resize') {
      update((t) => resizeNotes(t, d.original, d.ids, (p.x - d.x0) / ppt, grid))
    } else if (d.kind === 'box') {
      const x0 = d.tick0 * ppt
      const y0 = (127 - d.pitch0) * ROW_H
      setBox({ x: Math.min(x0, p.x), y: Math.min(y0, p.y), w: Math.abs(p.x - x0), h: Math.abs(p.y - y0) })
      const t = projectStore.get().tracks.find((x) => x.id === track.id)!
      setSelected(new Set([...d.add, ...notesInBox(t, d.tick0, p.tick, d.pitch0, p.pitch)]))
    }
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    setBox(null)
    if (d?.kind === 'move' || d?.kind === 'resize') {
      // New notes get the length of the last one drawn, clicked or resized.
      const n = projectStore.get().tracks.find((t) => t.id === track.id)?.notes.find((x) => x.id === d.anchor.id)
      if (n) setLastLen(n.durationTicks)
    }
  }

  // --- Velocity lane: drag a bar (or the selected notes at that spot) up or down ---

  const velAt = (e: { clientY: number }, el: HTMLElement) => 1 - (e.clientY - el.getBoundingClientRect().top) / VEL_H
  const onVelDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    const near = notes.filter((n) => Math.abs(n.startTick * ppt - x) <= 4)
    if (near.length === 0) return
    const picked = near.filter((n) => selected.has(n.id))
    const ids = new Set((picked.length ? picked : near).map((n) => n.id))
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind: 'vel', ids }
    update((t) => setVelocities(t, ids, velAt(e, e.currentTarget)))
  }
  const onVelMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d?.kind === 'vel') update((t) => setVelocities(t, d.ids, velAt(e, e.currentTarget)))
  }

  const current = () => projectStore.get().tracks.find((t) => t.id === track.id)!
  /** Applies an edit that returns new note ids, and selects them. */
  const editAndSelect = (fn: (t: Track) => { track: Track; ids: Set<string> }) => {
    let ids = new Set<string>()
    update((t) => {
      const r = fn(t)
      ids = r.ids
      return r.track
    })
    if (ids.size) setSelected(ids)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const ctrl = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    const sel = new Set(selected)
    let handled = true
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size) {
      update((t) => deleteNotes(t, sel))
      setSelected(new Set())
    } else if (e.key === 'Escape') setSelected(new Set())
    else if (ctrl && key === 'a') setSelected(new Set(notes.map((n) => n.id)))
    else if (ctrl && (key === 'c' || key === 'x') && sel.size) {
      clipboard.setNotes(copyNotes(current(), sel))
      if (key === 'x') {
        update((t) => deleteNotes(t, sel))
        setSelected(new Set())
      }
    } else if (ctrl && key === 'v' && clipboard.notes()) editAndSelect((t) => pasteNotes(t, clipboard.notes()!))
    else if (ctrl && key === 'd' && sel.size) editAndSelect((t) => duplicateNotes(t, sel, grid > 1 ? grid : step))
    else if (!ctrl && sel.size && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const g = grid > 1 ? grid : step
      update((t) => moveNotes(t, t.notes, sel, g * (e.key === 'ArrowLeft' ? -1 : 1), 0, g))
    } else if (!ctrl && sel.size && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const d = (e.shiftKey ? 12 : 1) * (e.key === 'ArrowDown' ? -1 : 1)
      update((t) => moveNotes(t, t.notes, sel, 0, d))
    } else handled = false
    if (handled) e.preventDefault()
  }

  // --- Drawing ---

  const ruler = Array.from({ length: viewBars }, (_, b) => (
    <span key={b} className={`pr-bar-num${b >= track.lengthBars ? ' after' : ''}`} style={{ left: b * BAR_TICKS * ppt }}>
      {b + 1}
    </span>
  ))
  const lines = []
  for (let t = step; t < viewLen; t += step) {
    const cls = t % BAR_TICKS === 0 ? 'bar' : t % PPQ === 0 ? 'beat' : 'step'
    if (cls === 'step' && ZOOMS[zoom] < 8) continue // too dense to help
    lines.push(<div key={t} className={`pr-line ${cls}`} style={{ left: Math.round(t * ppt) }} />)
  }
  const keys = Array.from({ length: PITCHES }, (_, i) => {
    const p = 127 - i
    return (
      <div
        key={p}
        className={`pr-key${BLACK.has(p % 12) ? ' black' : ''}`}
        onPointerDown={(e) => e.button === 0 && preview(track.id, p, VELOCITY.normal)}
        title={noteName(p)}
      >
        {p % 12 === 0 ? noteName(p) : ''}
      </div>
    )
  })
  const rows = Array.from({ length: PITCHES }, (_, i) => <div key={i} className={`pr-row${BLACK.has((127 - i) % 12) ? ' black' : ''}${(127 - i) % 12 === 0 ? ' c' : ''}`} />)

  return (
    <div className="pr" style={{ ['--seq-color' as string]: `var(--px-track-${track.color})` }}>
      <div className="pr-toolbar">
        <span className="pr-pat" title="The pattern shown (pick it in the sequencer)">
          PAT {patternLetter(track.pattern)}
        </span>
        <LengthControl bars={track.lengthBars} labelClassName="pr-label" onChange={(n) => update((t) => setLengthBars(t, n))} />
        <span className="seq-group" role="radiogroup" aria-label="Snap">
          <span className="pr-label">SNAP</span>
          {SNAPS.map((s) => (
            <button key={s.value} className="seq-btn" aria-pressed={snap === s.value} onClick={() => setSnap(s.value)}>
              {s.label}
            </button>
          ))}
        </span>
        <span className="seq-group" aria-label="Zoom">
          <button className="seq-btn" disabled={zoom === 0} title="Zoom out" onClick={() => setZoom(zoom - 1)}>
            -
          </button>
          <button className="seq-btn" disabled={zoom === ZOOMS.length - 1} title="Zoom in" onClick={() => setZoom(zoom + 1)}>
            +
          </button>
        </span>
        {mono && (
          <button className="seq-btn" aria-pressed={slideTool} title="While on, click a note to make it glide into the next" onClick={() => setSlideTool(!slideTool)}>
            SLIDE
          </button>
        )}
        <button className="seq-btn" disabled={track.notes.length === 0} title="Remove every note from this pattern (Ctrl+Z brings them back)" onClick={() => projectStore.updateTrack(track.id, clearPattern, `CLEAR (${track.name.toUpperCase()})`)}>
          CLEAR
        </button>
        <span className="seq-group" role="radiogroup" aria-label="Recording timing">
          <span className="pr-label">REC</span>
          <button className="seq-btn" aria-pressed={!track.recFree} title="REC snaps notes to steps" onClick={() => update((t) => (t.kind === 'synth' ? { ...t, recFree: false } : t))}>
            SNAP
          </button>
          <button className="seq-btn" aria-pressed={track.recFree} title="REC keeps the timing as you played it" onClick={() => update((t) => (t.kind === 'synth' ? { ...t, recFree: true } : t))}>
            FREE
          </button>
        </span>
      </div>
      <p
        className="hint pr-hint"
        title="Click: draw. Drag: move. Drag the right edge: length. Right-click: delete. Shift-drag: select. With notes selected: Ctrl+C copy, Ctrl+X cut, Ctrl+V paste (same place), Ctrl+D duplicate after, arrows move (Shift: octave), Delete removes."
      >
        {slideTool && mono
          ? 'CLICK A NOTE TO SLIDE INTO THE NEXT'
          : selected.size
            ? 'CTRL+C/X/V COPY · CTRL+D DUPLICATE · ARROWS MOVE (SHIFT: OCTAVE) · DELETE'
            : 'CLICK: DRAW · DRAG: MOVE · EDGE: LENGTH · RIGHT-CLICK: DELETE · SHIFT-DRAG: SELECT'}
      </p>
      <div className="pr-scroll" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown} aria-label="Piano roll">
        <div className="pr-canvas" style={{ gridTemplateColumns: `${KEYS_W}px ${width}px`, gridTemplateRows: `${RULER_H}px ${PITCHES * ROW_H}px ${VEL_H}px` }}>
          <div className="pr-corner" />
          <div className="pr-ruler">{ruler}</div>
          <div className="pr-keys">{keys}</div>
          <div
            className={`pr-grid${slideTool && mono ? ' slide-mode' : ''}`}
            ref={gridRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onContextMenu={(e) => e.preventDefault()}
          >
            {rows}
            {lines}
            <div className="pr-after" style={{ left: Math.round(len * ppt) }} aria-hidden />
            {notes.map((n) => (
              <div
                key={n.id}
                data-note={n.id}
                className={['pr-note', velocityClass(n.velocity), selected.has(n.id) && 'selected', hidden.has(n.id) && 'mono-hidden', n.slide && (mono ? 'slide' : 'slide ignored')]
                  .filter(Boolean)
                  .join(' ')}
                style={{ left: n.startTick * ppt, top: (127 - n.pitch) * ROW_H, width: Math.max(3, n.durationTicks * ppt - 1) }}
                title={`${noteName(n.pitch)}, velocity ${Math.round(n.velocity * 100)}`}
              />
            ))}
            <div className="pr-live-layer" ref={liveRef} aria-hidden />
            {box && <div className="pr-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
            <div className="pr-playhead" ref={headRef} aria-hidden />
          </div>
          <div className="pr-velcorner">VEL</div>
          <div className="pr-vel" onPointerDown={onVelDown} onPointerMove={onVelMove} onPointerUp={onUp} onPointerCancel={onUp}>
            {notes.map((n) => (
              <div
                key={n.id}
                className={`pr-velbar${selected.has(n.id) ? ' selected' : ''}`}
                style={{ left: n.startTick * ppt, height: Math.max(2, Math.round(n.velocity * (VEL_H - 4))) }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

