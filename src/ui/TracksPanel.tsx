/**
 * The Tracks window: every track with color, name, type, mute, solo, volume,
 * level meter and keyboard selection. Add, rename, reorder and delete here.
 *
 * Volume, mute and solo are track data played through the engine's channel
 * strips, so a future Mixer window can show the same controls differently.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../app/context'
import { TRACK_COLORS, type Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import {
  addTrack,
  canAddTrack,
  moveTrack,
  removeTrack,
  renameTrack,
  setKeysTrack,
  setTrackColor,
  setTrackVolume,
  toggleMute,
  toggleSolo,
} from '../state/tracks'
import { useWindowActions } from '../windows/actions'
import { Meter } from './Meter'
import './tracks.css'

const VOLUME_STEPS = 10

export function TracksPanel() {
  const tracks = useProject((p) => p.tracks)
  const keysTrackId = useProject((p) => p.keysTrackId)
  const { openTrackWindow } = useWindowActions()
  const project = useProject((p) => p)
  const full = !canAddTrack(project)
  const hasInput = !canAddTrack(project, 'input') && !full
  const listRef = useRef<HTMLDivElement>(null)

  const add = (kind: Track['kind']) => {
    let id: string | null = null
    projectStore.set((p) => {
      const r = addTrack(p, kind)
      id = r.id
      return r.project
    })
    // New note tracks open their sequencer; an input opens its controls.
    if (id) openTrackWindow(kind === 'input' ? 'sound' : 'sequencer', id)
  }

  /** Drag a row's handle up or down; rows reorder live as it passes others. */
  const startReorder = (e: ReactPointerEvent, id: string) => {
    e.preventDefault()
    const handle = e.currentTarget as HTMLElement
    handle.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-track]') ?? [])]
      const over = rows.findIndex((r) => {
        const b = r.getBoundingClientRect()
        return ev.clientY >= b.top && ev.clientY < b.bottom
      })
      if (over >= 0 && rows[over].dataset.track !== id) projectStore.set((p) => moveTrack(p, id, over))
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  return (
    <div className="trk">
      <div className="trk-toolbar">
        <button className="seq-btn" disabled={full} onClick={() => add('synth')}>
          + SYNTH
        </button>
        <button className="seq-btn" disabled={full} onClick={() => add('drum')}>
          + DRUMS
        </button>
        <button
          className="seq-btn"
          disabled={full || hasInput}
          title={hasInput ? 'One live input at a time' : 'Live input: guitar, mic, line in'}
          onClick={() => add('input')}
        >
          + INPUT
        </button>
        <span className="hint">
          {tracks.length}/16{full && ' (full)'}
        </span>
      </div>
      <div className="trk-list" ref={listRef}>
        {tracks.map((t) => (
          <TrackRow
            key={t.id}
            track={t}
            isKeys={t.id === keysTrackId}
            onlyTrack={tracks.filter((x) => x.kind !== 'input').length === 1 && t.kind !== 'input'}
            onReorder={(e) => startReorder(e, t.id)}
            onOpen={() => openTrackWindow('sequencer', t.id)}
            onOpenSound={() => openTrackWindow('sound', t.id)}
          />
        ))}
      </div>
    </div>
  )
}

type RowProps = {
  track: Track
  isKeys: boolean
  onlyTrack: boolean
  onReorder: (e: ReactPointerEvent) => void
  onOpen: () => void
  onOpenSound: () => void
}

function TrackRow({ track: t, isKeys, onlyTrack, onReorder, onOpen, onOpenSound }: RowProps) {
  const { engine } = useApp()
  const [renaming, setRenaming] = useState(false)
  const [picking, setPicking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = projectStore.set

  // A delete click must be confirmed within 3 s.
  useEffect(() => {
    if (!confirmDelete) return
    const id = setTimeout(() => setConfirmDelete(false), 3000)
    return () => clearTimeout(id)
  }, [confirmDelete])

  const meter = useMemo(() => (engine ? (l: Parameters<typeof engine.tracks.onMeter>[1]) => engine.tracks.onMeter(t.id, l) : null), [engine, t.id])

  return (
    <div className={`trk-row${isKeys ? ' keys' : ''}`} data-track={t.id} style={{ ['--trk-color' as string]: `var(--px-track-${t.color})` }}>
      <span className="trk-handle" title="Drag to reorder" onPointerDown={onReorder} aria-hidden>
        ≡
      </span>
      <button className="trk-color" title="Track color" aria-label="Track color" onClick={() => setPicking((v) => !v)} />
      {renaming ? (
        <input
          className="px-input trk-name-input"
          defaultValue={t.name}
          autoFocus
          maxLength={32}
          onBlur={(e) => {
            set((p) => renameTrack(p, t.id, e.target.value))
            setRenaming(false)
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
        />
      ) : (
        <span className="trk-name" title="Double-click to rename" onDoubleClick={() => setRenaming(true)}>
          {t.name}
        </span>
      )}
      <span className="trk-kind">{t.kind === 'synth' ? 'SYN' : t.kind === 'drum' ? 'DRM' : 'IN'}</span>
      <button className="seq-btn trk-toggle" aria-pressed={t.muted} title="Mute" onClick={() => set((p) => toggleMute(p, t.id))}>
        M
      </button>
      <button className="seq-btn trk-toggle solo" aria-pressed={t.solo} title="Solo" onClick={() => set((p) => toggleSolo(p, t.id))}>
        S
      </button>
      <VolumeBar value={t.volume} onChange={(v) => set((p) => setTrackVolume(p, t.id, v))} />
      <span className="trk-meter">
        <Meter source={meter} horizontal label={`${t.name} level`} />
      </span>
      {t.kind === 'input' ? (
        <span className="trk-spacer" aria-hidden />
      ) : (
        <>
          <button
            className="seq-btn trk-keys"
            aria-pressed={isKeys}
            title={isKeys ? 'The keyboard plays this track' : 'Play this track from the keyboard'}
            onClick={() => set((p) => setKeysTrack(p, t.id))}
          >
            ♪
          </button>
          <button className="seq-btn" title="Open sequencer" onClick={onOpen}>
            SEQ
          </button>
        </>
      )}
      <button className="seq-btn" title="Open sound settings" onClick={onOpenSound}>
        SND
      </button>
      <button
        className={`seq-btn trk-delete${confirmDelete ? ' confirm' : ''}`}
        disabled={onlyTrack}
        title={onlyTrack ? 'A project needs at least one synth or drum track' : 'Delete track (click twice)'}
        onClick={() => (confirmDelete ? set((p) => removeTrack(p, t.id)) : setConfirmDelete(true))}
      >
        {confirmDelete ? 'DEL?' : 'x'}
      </button>

      {picking && (
        <div className="trk-swatches" role="listbox" aria-label="Track color">
          {Array.from({ length: TRACK_COLORS }, (_, c) => (
            <button
              key={c}
              role="option"
              aria-selected={t.color === c}
              style={{ background: `var(--px-track-${c})` }}
              onClick={() => {
                set((p) => setTrackColor(p, t.id, c))
                setPicking(false)
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Blocky volume bar: drag across it, or use arrow keys when focused. */
function VolumeBar({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const at = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onChange(Math.round(((e.clientX - r.left) / r.width) * VOLUME_STEPS) / VOLUME_STEPS)
  }
  const lit = Math.round(value * VOLUME_STEPS)
  return (
    <div
      className="trk-volume"
      role="slider"
      tabIndex={0}
      aria-label="Volume"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      title={`Volume ${Math.round(value * 100)}%`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        at(e)
      }}
      onPointerMove={(e) => e.buttons & 1 && at(e)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
        if (!step) return
        e.preventDefault()
        onChange(Math.max(0, Math.min(1, value + step / VOLUME_STEPS)))
      }}
    >
      {Array.from({ length: VOLUME_STEPS }, (_, i) => (
        <span key={i} className={i < lit ? 'on' : undefined} />
      ))}
    </div>
  )
}
