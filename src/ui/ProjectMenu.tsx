/**
 * The PROJECT menu in the header: project name (rename), New, Import .zip,
 * Export .zip, with the export choice and replace confirmation dialogs.
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/context'
import type { AudioFormat } from '../io/projectActions'
import { type ExportChoice, exportOptions, hasWork, newProject } from '../io/projectBasics'

/** Exports and imports (with the renderer and zip code) load when first used. */
const actions = () => import('../io/projectActions')
import { isAudible } from '../state/tracks'
import { renderSeconds } from '../audio/renderPlan'
import { formatDuration } from '../samples/library'
import { ZipError } from '../io/zip'
import { formatBytes, ImportError } from '../samples/library'
import { trackHasNotes } from '../state/pattern'
import { songEndBar } from '../state/song'
import { projectStore, useProject } from '../state/projectStore'
import { Dialog } from './Dialog'
import './project.css'

type Pending = { kind: 'new' } | { kind: 'import'; file: File }
type Notice = { tone: 'ok' | 'err'; lines: string[] }

export function ProjectMenu() {
  const { stop } = useApp()
  const name = useProject((p) => p.name)
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [exporting, setExporting] = useState<null | 'choose' | 'busy'>(null)
  const [confirm, setConfirm] = useState<Pending | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [audioDialog, setAudioDialog] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const midiInput = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  /** Replace waiting for "export first" to finish; dropped if the export is cancelled or fails. */
  const afterExport = useRef<Pending | null>(null)

  // Success messages fade after a few seconds; errors stay until clicked.
  useEffect(() => {
    if (notice?.tone !== 'ok') return
    const id = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(id)
  }, [notice])

  // Close the menu on outside click.
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const startExport = async (choice?: ExportChoice) => {
    const opts = exportOptions()
    // Only ask when there's a real choice to make.
    if (!choice && opts.all.count > 0 && opts.all.count !== opts.used.count) return setExporting('choose')
    setExporting('busy')
    try {
      await (await actions()).exportProject(choice ?? 'used')
      setNotice({ tone: 'ok', lines: ['Project exported.'] })
      const next = afterExport.current
      afterExport.current = null
      if (next) await run(next)
    } catch (e) {
      afterExport.current = null
      setNotice({ tone: 'err', lines: [`Export failed: ${String(e)}`] })
    } finally {
      setExporting(null)
    }
  }

  const cancelExport = () => {
    afterExport.current = null // cancelling "export first" also cancels the replace
    setExporting(null)
  }

  const run = async (p: Pending) => {
    setConfirm(null)
    stop()
    if (p.kind === 'new') {
      newProject()
      return setNotice({ tone: 'ok', lines: ['Started a new project.'] })
    }
    try {
      const r = await (await actions()).importProject(p.file)
      const samples = [r.samplesAdded && `${r.samplesAdded} sample${r.samplesAdded > 1 ? 's' : ''} added`, r.samplesReused && `${r.samplesReused} already in your library`]
        .filter(Boolean)
        .join(', ')
      setNotice({ tone: r.problems.length ? 'err' : 'ok', lines: [`Opened "${r.name}"${samples ? ` (${samples})` : ''}.`, ...r.problems] })
    } catch (e) {
      setNotice({ tone: 'err', lines: [e instanceof ZipError || e instanceof ImportError ? e.message : `Couldn't open the file: ${String(e)}`] })
    }
  }

  /** MIDI files (Milestone 22): import adds tracks, so it needs no "replace?" question. */
  const importMidiFile = async (file: File) => {
    try {
      const r = await (await actions()).importMidi(file)
      const lines = [
        r.added ? `Added ${r.added} track${r.added > 1 ? 's' : ''} from "${file.name}".` : `Nothing added from "${file.name}".`,
        ...(r.tempo.used ? [`Tempo set to the file's ${r.tempo.file} BPM.`] : []),
        ...r.problems,
      ]
      setNotice({ tone: r.problems.length || !r.added ? 'err' : 'ok', lines })
    } catch (e) {
      setNotice({ tone: 'err', lines: [e instanceof Error ? e.message : `Couldn't read the file: ${String(e)}`] })
    }
  }
  const exportMidiFile = async () => {
    try {
      const ok = await (await actions()).exportMidi()
      setNotice(ok ? { tone: 'ok', lines: ['MIDI exported.'] } : { tone: 'err', lines: ['Nothing to export: add notes (and in SONG mode, clips) first.'] })
    } catch (e) {
      setNotice({ tone: 'err', lines: [`MIDI export failed: ${String(e)}`] })
    }
  }

  const request = (p: Pending) => {
    setOpen(false)
    if (hasWork()) setConfirm(p)
    else void run(p)
  }

  return (
    <div className="prj" ref={menuRef}>
      {renaming ? (
        <input
          className="px-input prj-name-input"
          defaultValue={name}
          autoFocus
          maxLength={64}
          aria-label="Project name"
          onBlur={(e) => {
            const v = e.target.value.trim()
            if (v) projectStore.set((p) => ({ ...p, name: v }))
            setRenaming(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
        />
      ) : (
        <button className="prj-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="prj-label">PROJECT</span> {name} ▾
        </button>
      )}

      {open && (
        <div className="prj-menu" role="menu">
          <button role="menuitem" onClick={() => (setOpen(false), setRenaming(true))}>
            Rename...
          </button>
          <button role="menuitem" onClick={() => request({ kind: 'new' })}>
            New project
          </button>
          <button role="menuitem" onClick={() => (setOpen(false), fileInput.current?.click())}>
            Import .zip...
          </button>
          <button role="menuitem" onClick={() => (setOpen(false), void startExport())}>
            Export .zip
          </button>
          <button role="menuitem" onClick={() => (setOpen(false), setAudioDialog(true))}>
            Export audio...
          </button>
          <button role="menuitem" title="Adds the file's parts as new tracks" onClick={() => (setOpen(false), midiInput.current?.click())}>
            Import MIDI...
          </button>
          <button role="menuitem" title="The notes of what plays (the song in SONG mode, the loop in LOOP mode), for other music software" onClick={() => (setOpen(false), void exportMidiFile())}>
            Export MIDI
          </button>
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) request({ kind: 'import', file })
        }}
      />

      <input
        ref={midiInput}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void importMidiFile(file)
        }}
      />

      {exporting === 'busy' && <span className="prj-status">Exporting...</span>}
      {notice && (
        <span className={`prj-status ${notice.tone}`} role="status" title={notice.lines.join('\n')} onClick={() => setNotice(null)}>
          {notice.lines[0]}
          {notice.lines.length > 1 && ` (+${notice.lines.length - 1} problem${notice.lines.length > 2 ? 's' : ''}: hover)`}
        </span>
      )}

      {audioDialog && (
        <AudioExportDialog
          onClose={(n) => {
            setAudioDialog(false)
            if (n) setNotice(n)
          }}
        />
      )}
      {exporting === 'choose' && (
        <ExportDialog onPick={(c) => void startExport(c)} onCancel={cancelExport} />
      )}
      {confirm && (
        <Dialog title={confirm.kind === 'new' ? 'Start a new project?' : `Open "${confirm.file.name}"?`} onCancel={() => setConfirm(null)}>
          <p>
            This replaces <strong>{name}</strong>. Your samples stay in the library, but the current tracks and patterns will be
            gone unless you export them first.
          </p>
          <div className="dlg-buttons">
            <button
              className="seq-btn"
              onClick={() => {
                afterExport.current = confirm
                setConfirm(null)
                void startExport()
              }}
            >
              EXPORT FIRST
            </button>
            <button className="seq-btn danger" onClick={() => void run(confirm)}>
              REPLACE
            </button>
            <button className="seq-btn" onClick={() => setConfirm(null)}>
              CANCEL
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

const REPEATS = [1, 2, 4, 8, 16]
const TAILS = [0, 1, 2, 4]

/** Format, repeats and tail; then render with progress and download. */
function AudioExportDialog({ onClose }: { onClose: (n?: Notice) => void }) {
  const project = useProject((p) => p)
  const [what, setWhat] = useState<'mix' | 'stems'>('mix')
  const [format, setFormat] = useState<AudioFormat>('wav')
  const [loops, setLoops] = useState(4)
  const [tail, setTail] = useState(2)
  const [progress, setProgress] = useState<{ stage: string; fraction: number } | null>(null)
  const { total } = renderSeconds(project, loops, tail)
  const stemCount = project.tracks.filter((t) => t.kind !== 'input' && isAudible(project, t)).length
  const stems = what === 'stems'
  const estimate = stems ? stemCount * total * 44100 * 2 * 2 : format === 'wav' ? total * 44100 * 2 * 2 : (total * 192_000) / 8
  const song = project.song.mode === 'song'
  // What will play: in SONG mode, clips; in LOOP mode, each track's current pattern.
  const hasNotes = song ? project.song.clips.length > 0 && project.tracks.some(trackHasNotes) : project.tracks.some((t) => t.notes.length > 0)
  const hasInput = project.tracks.some((t) => t.kind === 'input')

  const render = async () => {
    setProgress({ stage: 'Rendering', fraction: 0 })
    try {
      const onProgress = (stage: string, fraction: number) => setProgress({ stage, fraction })
      const lines: string[] = []
      if (stems) {
        const r = await (await actions()).exportStems(loops, tail, onProgress)
        lines.push(`Exported ${r.count} stem${r.count === 1 ? '' : 's'} of ${formatDuration(r.seconds)} as WAV files in a zip.`)
        if (r.normalized) lines.push('Together they were louder than full scale, so all were turned down by the same amount.')
      } else {
        const r = await (await actions()).exportAudio(format, loops, tail, onProgress)
        lines.push(`Exported ${formatDuration(r.seconds)} of audio as ${format.toUpperCase()}.`)
        if (r.normalized) lines.push('The mix was louder than full scale, so it was turned down to avoid distortion.')
      }
      onClose({ tone: 'ok', lines })
    } catch (e) {
      onClose({ tone: 'err', lines: [`Audio export failed: ${String(e)}`] })
    }
  }

  const choice = <T,>(label: string, values: readonly T[], value: T, set: (v: T) => void, show: (v: T) => string) => (
    <div className="dlg-row">
      <span className="dlg-label">{label}</span>
      {values.map((v) => (
        <button key={String(v)} className="seq-btn" aria-pressed={v === value} disabled={!!progress} onClick={() => set(v)}>
          {show(v)}
        </button>
      ))}
    </div>
  )

  return (
    <Dialog title="Export audio" onCancel={() => !progress && onClose()}>
      {choice('EXPORT', ['mix', 'stems'] as const, what, setWhat, (w) => (w === 'mix' ? 'THE MIX' : 'STEMS'))}
      {stems ? (
        <div className="dlg-row">
          <span className="dlg-label">FORMAT</span>
          WAV files in a zip, one per track you can hear ({stemCount}), each with its own echoes and reverb.
        </div>
      ) : (
        choice('FORMAT', ['wav', 'mp3'] as AudioFormat[], format, setFormat, (f) => (f === 'wav' ? 'WAV (lossless)' : 'MP3 (192 kbps)'))
      )}
      {song ? (
        <div className="dlg-row">
          <span className="dlg-label">SONG</span>
          The whole song, from bar 1 ({songEndBar(project.song)} bars). Switch to LOOP to export repeats of the loop.
        </div>
      ) : (
        choice('REPEATS', REPEATS, loops, setLoops, (n) => `${n}x`)
      )}
      {choice('TAIL', TAILS, tail, setTail, (n) => `${n}s`)}
      <p className="hint">
        Length {formatDuration(total)}, about {formatBytes(estimate)}. The tail lets reverb and echoes ring out.
        {hasInput && ' The live input is not included (only recorded audio can be exported).'}
      </p>
      {stems && stemCount === 0 && <p className="dlg-warn">Every track is muted, so there is nothing to export.</p>}
      {!hasNotes && (
        <p className="dlg-warn">
          {song ? 'The song has no clips with notes yet, so the export would be silent.' : 'There are no notes yet, so the export would be silent.'}
        </p>
      )}
      {progress ? (
        <div className="dlg-progress" role="progressbar" aria-valuenow={Math.round(progress.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="dlg-progress-bar">
            <span style={{ width: `${progress.fraction * 100}%` }} />
          </span>
          {progress.stage}...
        </div>
      ) : (
        <div className="dlg-buttons">
          <button className="seq-btn" autoFocus disabled={stems && stemCount === 0} onClick={() => void render()}>
            {stems ? 'EXPORT STEMS' : `EXPORT ${format.toUpperCase()}`}
          </button>
          <button className="seq-btn" onClick={() => onClose()}>
            CANCEL
          </button>
        </div>
      )}
    </Dialog>
  )
}

function ExportDialog({ onPick, onCancel }: { onPick: (c: ExportChoice) => void; onCancel: () => void }) {
  const o = exportOptions()
  const label = (n: number) => `${n} sample${n === 1 ? '' : 's'}`
  return (
    <Dialog title="Export project" onCancel={onCancel}>
      <p>Which samples should go in the zip?</p>
      <div className="dlg-buttons">
        <button className="seq-btn" autoFocus onClick={() => onPick('used')}>
          USED ONLY: {label(o.used.count)}, {formatBytes(o.used.bytes)}
        </button>
        <button className="seq-btn" onClick={() => onPick('all')}>
          WHOLE LIBRARY: {label(o.all.count)}, {formatBytes(o.all.bytes)}
        </button>
        <button className="seq-btn" onClick={onCancel}>
          CANCEL
        </button>
      </div>
    </Dialog>
  )
}
