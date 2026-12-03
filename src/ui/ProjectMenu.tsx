/**
 * The PROJECT menu in the header: project name (rename), New, Import .zip,
 * Export .zip, with the export choice and replace confirmation dialogs.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../app/context'
import { type ExportChoice, exportOptions, exportProject, hasWork, importProject, newProject } from '../io/projectActions'
import { ZipError } from '../io/zip'
import { formatBytes, ImportError } from '../samples/library'
import { projectStore, useProject } from '../state/projectStore'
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
  const fileInput = useRef<HTMLInputElement>(null)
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
      await exportProject(choice ?? 'used')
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
      const r = await importProject(p.file)
      const samples = [r.samplesAdded && `${r.samplesAdded} sample${r.samplesAdded > 1 ? 's' : ''} added`, r.samplesReused && `${r.samplesReused} already in your library`]
        .filter(Boolean)
        .join(', ')
      setNotice({ tone: r.problems.length ? 'err' : 'ok', lines: [`Opened "${r.name}"${samples ? ` (${samples})` : ''}.`, ...r.problems] })
    } catch (e) {
      setNotice({ tone: 'err', lines: [e instanceof ZipError || e instanceof ImportError ? e.message : `Couldn't open the file: ${String(e)}`] })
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

      {exporting === 'busy' && <span className="prj-status">Exporting...</span>}
      {notice && (
        <span className={`prj-status ${notice.tone}`} role="status" title={notice.lines.join('\n')} onClick={() => setNotice(null)}>
          {notice.lines[0]}
          {notice.lines.length > 1 && ` (+${notice.lines.length - 1} problem${notice.lines.length > 2 ? 's' : ''}: hover)`}
        </span>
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

/** A small pixel-style modal. Esc or clicking outside cancels. */
function Dialog({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCancel])
  return (
    <div className="dlg-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dlg panel" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}
