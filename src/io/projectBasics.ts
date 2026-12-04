/**
 * The light part of the project menu's actions, loaded with the page: what
 * an export would include, starting over, and whether there's work to lose.
 * The exports and imports themselves (`projectActions.ts`) load on demand.
 */

import { createEmptyProject, type Project } from '../state/project'
import { trackHasNotes } from '../state/pattern'
import { usedSampleIds } from '../state/tracks'
import { projectStore } from '../state/projectStore'
import { sampleLibrary } from '../samples/library'

export type ExportChoice = 'used' | 'all'

/** What each export choice would include, for the dialog. */
export function exportOptions(): Record<ExportChoice, { count: number; bytes: number }> {
  const used = usedSampleIds(projectStore.get())
  const all = sampleLibrary.get()
  const sum = (list: typeof all) => list.reduce((n, s) => n + s.size, 0)
  const inUse = all.filter((s) => used.has(s.id))
  return { used: { count: inUse.length, bytes: sum(inUse) }, all: { count: all.length, bytes: sum(all) } }
}

/** Replaces the whole project, as one undo step named `label`. */
export function replaceProject(p: Project, label: string) {
  projectStore.set(() => p, label)
}

export function newProject() {
  replaceProject(createEmptyProject(), 'NEW PROJECT')
}

/** Whether replacing the current project would lose anything worth asking about. */
export function hasWork(p: Project = projectStore.get()): boolean {
  const empty = createEmptyProject()
  return p.tracks.some(trackHasNotes) || p.tracks.length !== empty.tracks.length || p.name !== empty.name
}
