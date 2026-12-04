/**
 * The Song window (Milestone 13b): a bar ruler and a lane per track, with
 * pattern clips. Click a lane to place that track's current pattern; drag a
 * clip to move it, drag its right edge to repeat or shorten it; right-click
 * or Delete removes it. The ruler sets the start marker for SONG playback.
 *
 * Milestone 18: Shift-click or Shift-drag selects several clips, which move
 * together; Alt-drag copies; Ctrl+D duplicates after; Ctrl+C / Ctrl+V paste
 * at the start marker; +BAR / -BAR insert or remove a bar there.
 *
 * Milestone 20: A on a track's name unfolds its automation lanes below it;
 * MASTER at the bottom holds lanes for the shared effects and master level.
 */

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { patternAt, patternHasNotes, patternName } from '../state/pattern'
import { BAR_TICKS, type Clip, MAX_PATTERNS, patternLetter, type Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { clipboard } from '../state/clipboard'
import { addClip, clipEnd, clipsOf, copyClips, copyClipsBy, deleteBar, duplicateClips, hasLane, insertBar, moveClips, pasteClips, resizeClip, setClipPattern, setSongStart, songEndBar } from '../state/song'
import type { Project } from '../state/project'
import { onFrame } from './frameLoop'
import { AutoLanes } from './AutoLanes'
import './song.css'

const ZOOMS = [12, 16, 24, 32, 48] // px per bar
const LABEL_PX = 128
const HANDLE_PX = 8 // the right edge of a clip that stretches it
const EXTRA_BARS = 16 // empty bars after the song's end, to place more clips

type Drag =
  | { kind: 'move'; x: number; originals: Clip[]; copy: boolean; base: Project }
  | { kind: 'resize'; id: string; x: number; bars: number }
  | { kind: 'box'; bar0: number; lane0: number; add: Set<string> }

export function SongPanel() {
  const { playing, position } = useApp()
  const tracks = useProject((p) => p.tracks)
  const song = useProject((p) => p.song)
  const [zoom, setZoom] = useState(2)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const barPx = ZOOMS[zoom]
  // Bar numbers need about 3 characters of room; label fewer bars when they're narrow.
  const labelEvery = barPx >= 40 ? 1 : barPx >= 24 ? 2 : 4
  const lanes = tracks.filter(hasLane)
  const totalBars = Math.max(32, songEndBar(song) + EXTRA_BARS, song.startBar + EXTRA_BARS)
  const only = selected.size === 1 ? [...selected][0] : null
  const clip = song.clips.find((c) => c.id === only)
  const clipTrack = clip && tracks.find((t) => t.id === clip.trackId)
  // Which rows show their automation lanes (MASTER is 'master'). Rows with lanes are open unless
  // folded; a row that gets a new lane (drawn or recorded) opens, so the lane is seen.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [knownLanes, setKnownLanes] = useState(song.lanes)
  if (knownLanes !== song.lanes) {
    const fresh = song.lanes.filter((l) => !knownLanes.some((k) => k.id === l.id))
    setKnownLanes(song.lanes)
    if (fresh.length > 0) {
      const next = new Map(toggled)
      for (const l of fresh) next.set(l.trackId ?? 'master', true)
      setToggled(next)
    }
  }
  const rowKey = (id: string | null) => id ?? 'master'
  const isOpen = (key: string) => toggled.get(key) ?? song.lanes.some((l) => rowKey(l.trackId) === key)
  const toggle = (key: string) => setToggled(new Map(toggled).set(key, !isOpen(key)))
  const foldButton = (id: string | null, name: string) => {
    const key = id ?? 'master'
    const n = song.lanes.filter((l) => l.trackId === id).length
    return (
      <button
        className={`seq-btn song-fold${n > 0 ? ' used' : ''}`}
        aria-pressed={isOpen(key)}
        aria-label={`Automation lanes of ${name}`}
        title={`Automation lanes of ${name}${n > 0 ? ` (${n})` : ''}: settings that move while SONG plays`}
        onClick={() => toggle(key)}
      >
        A
      </button>
    )
  }
  const width = totalBars * barPx

  // Playhead (SONG mode), moved per frame; the view follows it.
  useEffect(() => {
    const head = headRef.current
    if (!head) return
    if (!playing || song.mode !== 'song') {
      head.style.display = 'none'
      return
    }
    return onFrame(() => {
      const x = LABEL_PX + (position() / BAR_TICKS) * barPx
      head.style.display = 'block'
      head.style.left = `${x}px`
      const view = scrollRef.current
      if (view && (x < view.scrollLeft + LABEL_PX || x > view.scrollLeft + view.clientWidth - barPx)) view.scrollLeft = x - LABEL_PX - barPx
    })
  }, [playing, position, song.mode, barPx])

  const barAt = (e: { clientX: number }, el: Element) => Math.floor((e.clientX - el.getBoundingClientRect().left) / barPx)

  const removeClips = (ids: ReadonlySet<string>) => {
    if (ids.size === 0) return
    projectStore.set((p) => ({ ...p, song: { ...p.song, clips: p.song.clips.filter((c) => !ids.has(c.id)) } }))
    setSelected(new Set())
  }

  /** Which lane a pointer is over (clamped to the lanes there are). */
  const laneAt = (clientY: number) => {
    const els = [...(canvasRef.current?.querySelectorAll('.song-lane') ?? [])]
    const i = els.findIndex((el) => clientY < el.getBoundingClientRect().bottom)
    return i < 0 ? els.length - 1 : i
  }
  const barAtX = (clientX: number) => {
    const area = canvasRef.current?.querySelector('.song-area')
    return area ? Math.max(0, Math.floor((clientX - area.getBoundingClientRect().left) / barPx)) : 0
  }

  const onLaneDown = (e: ReactPointerEvent<HTMLDivElement>, track: Track) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    scrollRef.current?.focus({ preventScroll: true })
    if (e.shiftKey) {
      // Box select across lanes and bars.
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { kind: 'box', bar0: barAtX(e.clientX), lane0: laneAt(e.clientY), add: new Set(selected) }
      onBoxMove(e)
      return
    }
    const { project, id } = addClip(projectStore.get(), track.id, barAt(e, e.currentTarget))
    if (id) {
      projectStore.set(() => project)
      setSelected(new Set([id]))
    } else setSelected(new Set())
  }

  const onBoxMove = (e: { clientX: number; clientY: number }) => {
    const d = drag.current
    const canvas = canvasRef.current
    if (d?.kind !== 'box' || !canvas) return
    const bar = barAtX(e.clientX)
    const lane = laneAt(e.clientY)
    const [b0, b1] = [Math.min(d.bar0, bar), Math.max(d.bar0, bar) + 1]
    const [l0, l1] = [Math.min(d.lane0, lane), Math.max(d.lane0, lane)]
    const laneEls = [...canvas.querySelectorAll('.song-lane')]
    const top = laneEls[l0]?.getBoundingClientRect().top ?? 0
    const bottom = laneEls[l1]?.getBoundingClientRect().bottom ?? 0
    const origin = canvas.getBoundingClientRect()
    setBox({ x: LABEL_PX + b0 * barPx, y: top - origin.top, w: (b1 - b0) * barPx, h: bottom - top })
    const ids = new Set(lanes.slice(l0, l1 + 1).map((t) => t.id))
    const inBox = projectStore.get().song.clips.filter((c) => ids.has(c.trackId) && c.startBar < b1 && clipEnd(c) > b0)
    setSelected(new Set([...d.add, ...inBox.map((c) => c.id)]))
  }

  const onClipDown = (e: ReactPointerEvent<HTMLDivElement>, c: Clip) => {
    if (e.button !== 0) return
    e.stopPropagation()
    scrollRef.current?.focus({ preventScroll: true })
    if (e.shiftKey) {
      const next = new Set(selected)
      if (next.has(c.id)) next.delete(c.id)
      else next.add(c.id)
      setSelected(next)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const group = selected.has(c.id) ? selected : new Set([c.id])
    setSelected(group)
    const r = e.currentTarget.getBoundingClientRect()
    const p = projectStore.get()
    if (e.clientX > r.right - HANDLE_PX && !e.altKey) drag.current = { kind: 'resize', id: c.id, x: e.clientX, bars: c.bars }
    else drag.current = { kind: 'move', x: e.clientX, originals: p.song.clips.filter((x) => group.has(x.id)), copy: e.altKey, base: p }
  }
  const onClipMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.kind === 'box') return
    const delta = Math.round((e.clientX - d.x) / barPx)
    if (d.kind === 'resize') projectStore.set((p) => resizeClip(p, d.id, d.bars + delta))
    else if (d.kind === 'move' && !d.copy) projectStore.set((p) => moveClips(p, d.originals, delta))
    else if (d.kind === 'move') {
      // Alt-drag: copies follow the pointer; the originals stay.
      const { project, ids } = copyClipsBy(d.base, d.originals, delta)
      projectStore.set(() => project)
      setSelected(new Set(ids.length ? ids : d.originals.map((c) => c.id)))
    }
  }
  const endDrag = () => {
    drag.current = null
    setBox(null)
  }

  /** Applies a change that returns new clip ids, and selects them. */
  const placeAndSelect = (fn: (p: Project) => { project: Project; ids: string[] }, label: string) => {
    let ids: string[] = []
    projectStore.set((p) => {
      const r = fn(p)
      ids = r.ids
      return r.project
    }, label)
    if (ids.length) setSelected(new Set(ids))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const ctrl = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    let handled = true
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) removeClips(selected)
    else if (e.key === 'Escape') setSelected(new Set())
    else if (ctrl && key === 'a') setSelected(new Set(song.clips.map((c) => c.id)))
    else if (ctrl && (key === 'c' || key === 'x') && selected.size) {
      clipboard.setClips(copyClips(projectStore.get(), selected))
      if (key === 'x') removeClips(selected)
    } else if (ctrl && key === 'v' && clipboard.clips()) placeAndSelect((p) => pasteClips(p, clipboard.clips()!, p.song.startBar), 'PASTE CLIPS')
    else if (ctrl && key === 'd' && selected.size) placeAndSelect((p) => duplicateClips(p, selected), 'DUPLICATE CLIPS')
    else handled = false
    if (handled) e.preventDefault()
  }

  return (
    <div className="song">
      <div className="song-toolbar">
        <span className="seq-group" role="group" aria-label="Zoom">
          ZOOM
          <button className="seq-btn" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Zoom out">
            -
          </button>
          <button className="seq-btn" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Zoom in">
            +
          </button>
        </span>
        {clip && clipTrack ? (
          <span className="seq-group" role="group" aria-label="Pattern of the selected clip" style={{ ['--seq-color' as string]: `var(--px-track-${clipTrack.color})` }}>
            CLIP
            {Array.from({ length: MAX_PATTERNS }, (_, i) => (
              <button
                key={i}
                className={`seq-btn seq-pat${patternHasNotes(clipTrack, i) ? ' used' : ''}`}
                aria-pressed={clip.pattern === i}
                onClick={() => projectStore.set((p) => setClipPattern(p, clip.id, i))}
              >
                {patternLetter(i)}
              </button>
            ))}
          </span>
        ) : (
          <span
            className="hint"
            title="Click a lane to place its track's current pattern. Drag a clip to move it, drag its right edge to repeat it. Right-click or Delete removes it. Shift-click or Shift-drag selects several; Alt-drag copies; Ctrl+D duplicates after; Ctrl+C then Ctrl+V pastes at the start marker. Click the ruler to set where SONG starts. A on a track (or MASTER) shows its automation lanes: click a lane to add a point, drag to move it (Shift: off the beat), right-click to delete."
          >
            {selected.size > 1 ? `${selected.size} CLIPS: DRAG, ALT-DRAG, CTRL+D, CTRL+C` : 'Click a lane to place a pattern'}
          </span>
        )}
        <span className="seq-group" role="group" aria-label="Bars at the start marker">
          <button className="seq-btn" title={`Insert an empty bar at bar ${song.startBar + 1} (the start marker): everything after moves right`} onClick={() => projectStore.set((p) => insertBar(p, p.song.startBar), 'INSERT BAR')}>
            +BAR
          </button>
          <button className="seq-btn" title={`Remove bar ${song.startBar + 1} (the start marker): everything after moves left`} onClick={() => projectStore.set((p) => deleteBar(p, p.song.startBar), 'DELETE BAR')}>
            -BAR
          </button>
        </span>
      </div>

      <div className="song-scroll" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown} aria-label="Song">
        <div className="song-canvas" ref={canvasRef} style={{ width: LABEL_PX + totalBars * barPx, ['--bar' as string]: `${barPx}px` }}>
          <div className="song-ruler">
            <span className="song-corner">{song.mode === 'song' ? 'SONG' : 'LOOP'}</span>
            <div
              className="song-bars"
              title="Click to set where SONG playback starts"
              onPointerDown={(e) => e.button === 0 && projectStore.set((p) => setSongStart(p, barAt(e, e.currentTarget)))}
            >
              {Array.from({ length: totalBars }, (_, b) => (
                <span key={b} className={b % 4 === 0 ? 'major' : undefined} style={{ left: b * barPx }}>
                  {b % labelEvery === 0 ? b + 1 : ''}
                </span>
              ))}
              <span className="song-start" style={{ left: song.startBar * barPx }} title={`SONG starts at bar ${song.startBar + 1}`} aria-label={`Start at bar ${song.startBar + 1}`} />
            </div>
          </div>

          {lanes.map((t) => (
            <Fragment key={t.id}>
              <div className="song-lane" style={{ ['--seq-color' as string]: `var(--px-track-${t.color})` }}>
                <span className="song-label" title={t.name}>
                  <span className="song-name">{t.name}</span>
                  {foldButton(t.id, t.name)}
                </span>
                <div className="song-area" onPointerDown={(e) => onLaneDown(e, t)} onPointerMove={onBoxMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
                  {clipsOf(song, t.id).map((c) => {
                    const pass = patternAt(t, c.pattern).lengthBars
                    const empty = !patternHasNotes(t, c.pattern)
                    return (
                      <div
                        key={c.id}
                        className={`song-clip${selected.has(c.id) ? ' selected' : ''}${empty ? ' empty' : ''}`}
                        style={{ left: c.startBar * barPx, width: c.bars * barPx }}
                        title={`${t.name}: pattern ${patternLetter(c.pattern)}${patternName(t, c.pattern) ? ` (${patternName(t, c.pattern)})` : ''}${empty ? ' (empty)' : ''}, bars ${c.startBar + 1}-${c.startBar + c.bars}`}
                        onPointerDown={(e) => onClipDown(e, c)}
                        onPointerMove={onClipMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          removeClips(selected.has(c.id) ? selected : new Set([c.id]))
                        }}
                      >
                        <span className="song-clip-name">
                          {patternLetter(c.pattern)}
                          {patternName(t, c.pattern) && ` ${patternName(t, c.pattern)}`}
                        </span>
                        {Array.from({ length: Math.ceil(c.bars / pass) - 1 }, (_, k) => (
                          <span key={k} className="song-repeat" style={{ left: (k + 1) * pass * barPx }} aria-hidden />
                        ))}
                        <span className="song-handle" aria-hidden />
                      </div>
                    )
                  })}
                </div>
              </div>
              {isOpen(t.id) && (
                <div className="song-autos" style={{ ['--seq-color' as string]: `var(--px-track-${t.color})` }}>
                  <AutoLanes trackId={t.id} barPx={barPx} width={width} />
                </div>
              )}
            </Fragment>
          ))}
          <div className="song-master">
            <span className="song-label">
              <span className="song-name">MASTER</span>
              {foldButton(null, 'MASTER')}
            </span>
            <div className="song-master-area" />
          </div>
          {isOpen('master') && (
            <div className="song-autos" style={{ ['--seq-color' as string]: 'var(--px-accent)' }}>
              <AutoLanes trackId={null} barPx={barPx} width={width} />
            </div>
          )}
          {box && <div className="song-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-hidden />}
          <div className="song-playhead" ref={headRef} aria-hidden />
        </div>
      </div>
    </div>
  )
}
