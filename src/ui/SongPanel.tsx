/**
 * The Song window (Milestone 13b): a bar ruler and a lane per track, with
 * pattern clips. Click a lane to place that track's current pattern; drag a
 * clip to move it, drag its right edge to repeat or shorten it; right-click
 * or Delete removes it. The ruler sets the start marker for SONG playback.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { patternAt, patternHasNotes } from '../state/pattern'
import { BAR_TICKS, type Clip, MAX_PATTERNS, patternLetter, type Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { addClip, clipsOf, hasLane, moveClip, removeClip, resizeClip, setClipPattern, setSongStart, songEndBar } from '../state/song'
import { onFrame } from './frameLoop'
import './song.css'

const ZOOMS = [12, 16, 24, 32, 48] // px per bar
const LABEL_PX = 96
const HANDLE_PX = 8 // the right edge of a clip that stretches it
const EXTRA_BARS = 16 // empty bars after the song's end, to place more clips

type Drag = { id: string; kind: 'move' | 'resize'; x: number; startBar: number; bars: number }

export function SongPanel() {
  const { playing, position } = useApp()
  const tracks = useProject((p) => p.tracks)
  const song = useProject((p) => p.song)
  const [zoom, setZoom] = useState(2)
  const [selected, setSelected] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const barPx = ZOOMS[zoom]
  // Bar numbers need about 3 characters of room; label fewer bars when they're narrow.
  const labelEvery = barPx >= 40 ? 1 : barPx >= 24 ? 2 : 4
  const lanes = tracks.filter(hasLane)
  const totalBars = Math.max(32, songEndBar(song) + EXTRA_BARS, song.startBar + EXTRA_BARS)
  const clip = song.clips.find((c) => c.id === selected)
  const clipTrack = clip && tracks.find((t) => t.id === clip.trackId)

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

  const onLaneDown = (e: ReactPointerEvent<HTMLDivElement>, track: Track) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    const { project, id } = addClip(projectStore.get(), track.id, barAt(e, e.currentTarget))
    if (id) {
      projectStore.set(() => project)
      setSelected(id)
    }
  }

  const onClipDown = (e: ReactPointerEvent<HTMLDivElement>, c: Clip) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setSelected(c.id)
    scrollRef.current?.focus({ preventScroll: true })
    const r = e.currentTarget.getBoundingClientRect()
    drag.current = { id: c.id, kind: e.clientX > r.right - HANDLE_PX ? 'resize' : 'move', x: e.clientX, startBar: c.startBar, bars: c.bars }
  }
  const onClipMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const delta = Math.round((e.clientX - d.x) / barPx)
    projectStore.set((p) => (d.kind === 'move' ? moveClip(p, d.id, d.startBar + delta) : resizeClip(p, d.id, d.bars + delta)))
  }
  const endDrag = () => (drag.current = null)

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault()
      projectStore.set((p) => removeClip(p, selected))
      setSelected(null)
    }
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
            title="Click a lane to place its track's current pattern. Drag a clip to move it, drag its right edge to repeat it. Right-click or Delete removes it. Click the ruler to set where SONG starts."
          >
            Click a lane to place a pattern
          </span>
        )}
      </div>

      <div className="song-scroll" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown} aria-label="Song">
        <div className="song-canvas" style={{ width: LABEL_PX + totalBars * barPx, ['--bar' as string]: `${barPx}px` }}>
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
            <div key={t.id} className="song-lane" style={{ ['--seq-color' as string]: `var(--px-track-${t.color})` }}>
              <span className="song-label" title={t.name}>
                {t.name}
              </span>
              <div className="song-area" onPointerDown={(e) => onLaneDown(e, t)}>
                {clipsOf(song, t.id).map((c) => {
                  const pass = patternAt(t, c.pattern).lengthBars
                  const empty = !patternHasNotes(t, c.pattern)
                  return (
                    <div
                      key={c.id}
                      className={`song-clip${c.id === selected ? ' selected' : ''}${empty ? ' empty' : ''}`}
                      style={{ left: c.startBar * barPx, width: c.bars * barPx }}
                      title={`${t.name}: pattern ${patternLetter(c.pattern)}${empty ? ' (empty)' : ''}, bars ${c.startBar + 1}-${c.startBar + c.bars}`}
                      onPointerDown={(e) => onClipDown(e, c)}
                      onPointerMove={onClipMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        projectStore.set((p) => removeClip(p, c.id))
                        if (selected === c.id) setSelected(null)
                      }}
                    >
                      <span className="song-clip-name">{patternLetter(c.pattern)}</span>
                      {Array.from({ length: Math.ceil(c.bars / pass) - 1 }, (_, k) => (
                        <span key={k} className="song-repeat" style={{ left: (k + 1) * pass * barPx }} aria-hidden />
                      ))}
                      <span className="song-handle" aria-hidden />
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
          <div className="song-playhead" ref={headRef} aria-hidden />
        </div>
      </div>
    </div>
  )
}
