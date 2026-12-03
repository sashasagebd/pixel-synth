/**
 * The single project store. The UI subscribes through useProject(); the audio
 * scheduler reads get() on every pump, so edits are heard on the next loop.
 *
 * The project autosaves to localStorage shortly after each change and is
 * restored on load. Export files (Milestone 7) remain the way to share work.
 *
 * Every change is recorded for undo / redo (Milestone 14, see history.ts).
 */

import { useSyncExternalStore } from 'react'
import { History } from './history'
import type { Project, Track } from './project'
import { parseProject } from './projectIO'

type Listener = () => void

const STORAGE_KEY = 'px-project'
const SAVE_DELAY_MS = 500

function load(): Project {
  try {
    return parseProject(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return parseProject(null)
  }
}

let project: Project = load()
const listeners = new Set<Listener>()

let saveTimer = 0
function saveNow() {
  clearTimeout(saveTimer)
  saveTimer = 0
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(project))
  } catch {
    // Storage full or unavailable (e.g. private mode): keep working unsaved.
  }
}
function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(saveNow, SAVE_DELAY_MS)
}
// Don't lose the last half second of edits when the tab closes.
window.addEventListener('pagehide', () => saveTimer && saveNow())

// Undo history. A pointer press starts a new gesture: changes to the same thing
// during one press (a drag) merge into one step. Captured before any handler runs.
const history = new History()
let gesture = 0
let holding = false
window.addEventListener('pointerdown', () => ((gesture += 1), (holding = true)), true)
window.addEventListener('pointerup', () => (holding = false), true)
window.addEventListener('pointercancel', () => (holding = false), true)

export type HistoryState = { undo: string | null; redo: string | null }
let historyState: HistoryState = { undo: null, redo: null }

function apply(next: Project) {
  project = next
  if (historyState.undo !== history.undoLabel || historyState.redo !== history.redoLabel) {
    historyState = { undo: history.undoLabel, redo: history.redoLabel }
  }
  scheduleSave()
  for (const l of listeners) l()
}

export const projectStore = {
  get: (): Project => project,
  /** Changes the project. `label` names the undo step instead of working it out (NEW, IMPORT). */
  set(update: (p: Project) => Project, label?: string) {
    const next = update(project)
    if (next === project) return
    history.record(project, next, gesture, holding, performance.now(), label)
    apply(next)
  },
  /** Undoes the last step; returns its name, or null if there was nothing to undo. */
  undo(): string | null {
    const e = history.undo()
    if (e) apply(e.before)
    return e?.label ?? null
  },
  redo(): string | null {
    const e = history.redo()
    if (e) apply(e.after)
    return e?.label ?? null
  },
  history: (): HistoryState => historyState,
  subscribe(l: Listener): () => void {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  updateTrack(id: string, update: (t: Track) => Track) {
    projectStore.set((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? update(t) : t)) }))
  },
}

/** Subscribes a component to part of the project. Keep selectors cheap and stable. */
export function useProject<T>(select: (p: Project) => T): T {
  return useSyncExternalStore(projectStore.subscribe, () => select(project))
}

/** What UNDO and REDO would do next (their names), for the header buttons. */
export function useHistory(): HistoryState {
  return useSyncExternalStore(projectStore.subscribe, projectStore.history)
}
