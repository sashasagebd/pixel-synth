/**
 * The single project store. The UI subscribes through useProject(); the audio
 * scheduler reads get() on every pump, so edits are heard on the next loop.
 *
 * The project autosaves to localStorage shortly after each change and is
 * restored on load. Export files (Milestone 7) remain the way to share work.
 */

import { useSyncExternalStore } from 'react'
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

export const projectStore = {
  get: (): Project => project,
  set(update: (p: Project) => Project) {
    const next = update(project)
    if (next === project) return
    project = next
    scheduleSave()
    for (const l of listeners) l()
  },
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
