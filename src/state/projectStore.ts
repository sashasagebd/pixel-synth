/**
 * The single project store. The UI subscribes through useProject(); the audio
 * scheduler reads get() on every pump, so edits are heard on the next loop.
 */

import { useSyncExternalStore } from 'react'
import { createEmptyProject, type Project, type Track } from './project'

type Listener = () => void

let project: Project = createEmptyProject()
const listeners = new Set<Listener>()

export const projectStore = {
  get: (): Project => project,
  set(update: (p: Project) => Project) {
    const next = update(project)
    if (next === project) return
    project = next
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
