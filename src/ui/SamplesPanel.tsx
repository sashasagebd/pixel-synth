/**
 * The Samples window: the sample library. Import with the button or by
 * dropping files on the window; preview, rename, delete; storage used.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../app/context'
import { useProject } from '../state/projectStore'
import { sampleUses } from '../state/tracks'
import { hasFiles, importFiles } from '../samples/import'
import {
  formatBytes,
  formatDuration,
  MAX_SAMPLE_SECONDS,
  type SampleMeta,
  sampleLibrary,
  storageEstimate,
  useSamples,
  useSamplesLoaded,
} from '../samples/library'
import './samples.css'

export function SamplesPanel() {
  const samples = useSamples()
  const loaded = useSamplesLoaded()
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<string[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { startAudio, engine } = useApp()
  const [previewing, setPreviewing] = useState<string | null>(null)

  /** ▶ plays (starting audio first if needed); ■ on the playing sample stops it. */
  const togglePreview = async (id: string) => {
    if (previewing === id) {
      engine?.stopPreview()
      setPreviewing(null)
      return
    }
    const e = await startAudio()
    setPreviewing(id)
    const ok = await e.previewSample(id)
    setPreviewing((cur) => (cur === id ? null : cur))
    if (!ok) setMessages([`Couldn't play that sample.`])
  }

  // Stop a preview when the window closes.
  useEffect(() => () => engine?.stopPreview(), [engine])

  // Storage figures change whenever the library does.
  useEffect(() => {
    let cancelled = false
    void storageEstimate().then((u) => !cancelled && setUsage(u))
    return () => {
      cancelled = true
    }
  }, [samples])

  const run = async (files: Iterable<File>) => {
    setBusy(true)
    setMessages([])
    const { added, errors } = await importFiles(files)
    setBusy(false)
    setMessages([...(added.length ? [`Imported ${added.length} sample${added.length > 1 ? 's' : ''}.`] : []), ...errors])
  }

  return (
    <div
      className={`smp${dragOver ? ' drag-over' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragOver(false)
        void run(e.dataTransfer.files)
      }}
    >
      <div className="smp-toolbar">
        <button className="seq-btn" disabled={busy} onClick={() => fileInput.current?.click()}>
          {busy ? 'IMPORTING...' : 'IMPORT'}
        </button>
        <span className="hint">or drop audio files here (up to {formatDuration(MAX_SAMPLE_SECONDS)} each)</span>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void run([...e.target.files])
            e.target.value = ''
          }}
        />
      </div>

      {messages.length > 0 && (
        <ul className="smp-messages" role="status">
          {messages.map((m, i) => (
            <li key={i} className={m.startsWith('Imported') ? 'ok' : 'err'}>
              {m}
            </li>
          ))}
        </ul>
      )}

      <div className="smp-list">
        {loaded && samples.length === 0 && <p className="hint">No samples yet. Import WAV, MP3 or OGG files.</p>}
        {samples.map((s) => (
          <SampleRow key={s.id} sample={s} playing={previewing === s.id} onPreview={() => void togglePreview(s.id)} />
        ))}
      </div>

      {usage && (
        <div className="smp-storage" title="Space this site uses in the browser (samples, settings, project)">
          <span className="smp-storage-bar">
            <span style={{ width: `${Math.min(100, Math.max(1, (usage.usage / usage.quota) * 100))}%` }} />
          </span>
          {formatBytes(usage.usage)} of {formatBytes(usage.quota)} used
        </div>
      )}
    </div>
  )
}

type RowProps = { sample: SampleMeta; playing: boolean; onPreview: () => void }

function SampleRow({ sample: s, playing, onPreview }: RowProps) {
  const uses = useProject((p) => sampleUses(p, s.id))
  const [renaming, setRenaming] = useState(false)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    if (!confirm) return
    const id = setTimeout(() => setConfirm(false), 3000)
    return () => clearTimeout(id)
  }, [confirm])

  return (
    <div className="smp-row">
      <button className="seq-btn smp-play" aria-pressed={playing} title={playing ? 'Stop preview' : 'Preview'} onClick={onPreview}>
        {playing ? '■' : '▶'}
      </button>
      {renaming ? (
        <input
          className="px-input smp-name-input"
          defaultValue={s.name}
          autoFocus
          maxLength={32}
          onBlur={(e) => {
            void sampleLibrary.rename(s.id, e.target.value)
            setRenaming(false)
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
        />
      ) : (
        <span className="smp-name" title="Double-click to rename" onDoubleClick={() => setRenaming(true)}>
          {s.name}
        </span>
      )}
      <span className="smp-info">{formatDuration(s.duration)}</span>
      <span className="smp-info">{formatBytes(s.size)}</span>
      <span className="smp-info" title="Kit rows and samplers using this sample">
        {uses > 0 ? `${uses} ROW${uses > 1 ? 'S' : ''}` : '-'}
      </span>
      <button
        className={`seq-btn trk-delete${confirm ? ' confirm' : ''}`}
        title={uses ? `Delete (used ${uses} time${uses > 1 ? 's' : ''} in kits or samplers; they'll show it as missing)` : 'Delete (click twice)'}
        onClick={() => (confirm ? void sampleLibrary.remove(s.id) : setConfirm(true))}
      >
        {confirm ? (uses ? `DEL? ${uses} USE${uses > 1 ? 'S' : ''}` : 'DEL?') : 'x'}
      </button>
    </div>
  )
}
