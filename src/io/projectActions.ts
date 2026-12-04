/**
 * Export and import actions, connecting project files to the project store
 * and sample library. Loaded on demand (the menu's light parts are in
 * `projectBasics.ts`).
 */

import { parseProject } from '../state/projectIO'
import { projectStore } from '../state/projectStore'
import { ImportError, sampleLibrary } from '../samples/library'
import { renderProject, renderStems } from '../audio/render'
import { encodeWav } from './wav'
import { exportFileName, fileBaseName, packProject, remapSamples, type SampleToPack, unpackProject } from './projectFile'
import { type ExportChoice, replaceProject } from './projectBasics'
import { usedSampleIds } from '../state/tracks'
import { createZip, ZipError } from './zip'

export type { ExportChoice } from './projectBasics'

export async function exportProject(choice: ExportChoice): Promise<void> {
  const project = projectStore.get()
  const used = usedSampleIds(project)
  const metas = sampleLibrary.get().filter((s) => choice === 'all' || used.has(s.id))
  const samples: SampleToPack[] = []
  for (const m of metas) {
    const bytes = await sampleLibrary.bytes(m.id)
    if (bytes) samples.push({ id: m.id, name: m.name, type: m.type, bytes: new Uint8Array(bytes) })
  }
  const zip = await packProject(project, samples)
  download(new Blob([zip as BlobPart], { type: 'application/zip' }), exportFileName(project.name))
}

export type AudioFormat = 'wav' | 'mp3'
export type AudioExportResult = { seconds: number; normalized: boolean; skippedInput: boolean }

/** Renders the project offline and downloads it as WAV or MP3. */
export async function exportAudio(
  format: AudioFormat,
  loops: number,
  tail: number,
  onProgress: (stage: string, fraction: number) => void,
): Promise<AudioExportResult> {
  const project = projectStore.get()
  const r = await renderProject(project, { loops, tail, onProgress: (f) => onProgress('Rendering', f) })
  let bytes: Uint8Array
  if (format === 'wav') {
    bytes = encodeWav(r.channels, r.sampleRate)
  } else {
    onProgress('Loading MP3 encoder', 0)
    const { encodeMp3 } = await import('./mp3') // only downloaded when needed
    bytes = await encodeMp3(r.channels, r.sampleRate, 192, (f) => onProgress('Encoding MP3', f))
  }
  download(new Blob([bytes as BlobPart], { type: format === 'wav' ? 'audio/wav' : 'audio/mpeg' }), `${fileBaseName(project.name)}.${format}`)
  return { seconds: r.seconds, normalized: r.normalized, skippedInput: r.skippedInput }
}

/**
 * Stem export (Milestone 16): every heard track rendered on its own, as WAVs
 * in a zip ("01 Bass.wav", ...), all the same length so they line up.
 */
export async function exportStems(loops: number, tail: number, onProgress: (stage: string, fraction: number) => void): Promise<AudioExportResult & { count: number }> {
  const project = projectStore.get()
  const r = await renderStems(project, { loops, tail, onProgress: (f) => onProgress('Rendering', f) })
  onProgress('Packing', 0)
  const pad = String(r.stems.length).length < 2 ? 2 : String(r.stems.length).length
  const files = r.stems.map((s, i) => ({ name: `${String(i + 1).padStart(pad, '0')} ${fileBaseName(s.track.name)}.wav`, data: encodeWav(s.channels, r.sampleRate) }))
  const zip = await createZip(files)
  download(new Blob([zip as BlobPart], { type: 'application/zip' }), `${fileBaseName(project.name)} stems.zip`)
  return { seconds: r.seconds, normalized: r.normalized, skippedInput: r.skippedInput, count: r.stems.length }
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type ImportResult = { name: string; samplesAdded: number; samplesReused: number; problems: string[] }

/**
 * Reads a project zip and replaces the current project with it. Samples go
 * into the library (or match ones already there). Throws ImportError or
 * ZipError with a user-facing message if the file can't be used at all.
 */
export async function importProject(file: File): Promise<ImportResult> {
  const { project: raw, samples } = await unpackProject(new Uint8Array(await file.arrayBuffer()))
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { tracks?: unknown }).tracks)) {
    throw new ZipError('The project data in this zip is damaged.')
  }
  const project = parseProject(raw)

  const map = new Map<string, string>()
  const problems: string[] = []
  let added = 0
  let reused = 0
  for (const s of samples) {
    const bytes = s.bytes.slice().buffer
    try {
      const dup = await sampleLibrary.findDuplicate(bytes)
      if (dup) {
        map.set(s.id, dup.id)
        reused++
      } else {
        const meta = await sampleLibrary.importBytes(s.file.split('/').pop() ?? s.name, s.name, s.type, bytes)
        map.set(s.id, meta.id)
        added++
      }
    } catch (e) {
      problems.push(e instanceof ImportError ? e.message : `${s.name}: couldn't import (${String(e)}).`)
    }
  }
  replaceProject(remapSamples(project, map), 'IMPORT')
  return { name: project.name, samplesAdded: added, samplesReused: reused, problems }
}




// --- MIDI files (Milestone 22) ---

/** Downloads what plays (the song in SONG mode, the loop in LOOP mode) as a .mid file. False if nothing would play. */
export async function exportMidi(): Promise<boolean> {
  const { projectToMidi } = await import('../state/midiSong')
  const { writeMidi } = await import('./midiFile')
  const project = projectStore.get()
  const song = projectToMidi(project)
  if (!song) return false
  download(new Blob([writeMidi(song) as BlobPart], { type: 'audio/midi' }), `${fileBaseName(project.name)}.mid`)
  return true
}

export type MidiImportResult = { added: number; problems: string[]; tempo: { file: number; used: boolean } }

/** Adds a .mid file's parts to the project as new tracks (one undo step). */
export async function importMidi(file: File): Promise<MidiImportResult> {
  const { importMidiSong } = await import('../state/midiSong')
  const { readMidi } = await import('./midiFile')
  const song = readMidi(new Uint8Array(await file.arrayBuffer()))
  if (song.parts.every((x) => x.notes.length === 0)) return { added: 0, problems: ['The MIDI file has no notes.'], tempo: { file: song.bpm, used: false } }
  const r = importMidiSong(projectStore.get(), song)
  if (r.added > 0) projectStore.set(() => r.project, 'IMPORT MIDI')
  return { added: r.added, problems: r.problems, tempo: r.tempo }
}
