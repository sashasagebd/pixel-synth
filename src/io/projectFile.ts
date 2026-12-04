/**
 * Project files: a zip with project.json and the sample audio files.
 * Pure (no storage or DOM), so it can be tested on its own; the UI layer
 * gathers sample bytes for export and stores samples on import.
 */

import type { Project } from '../state/project.ts'
import { createZip, readZip, ZipError } from './zip.ts'

export const FORMAT = 'pixel-synth-project'
export const FORMAT_VERSION = 1
const PROJECT_FILE = 'project.json'

export type FileSample = { id: string; name: string; type: string; file: string }
export type SampleToPack = { id: string; name: string; type: string; bytes: Uint8Array }
export type UnpackedSample = FileSample & { bytes: Uint8Array }

/** Sample ids that kit rows in the project use. */
export { usedSampleIds } from '../state/tracks.ts'

const EXT: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
}

/** A readable, safe file name inside the zip, e.g. "samples/s1a2-Boom_Hit.wav". */
function sampleFileName(s: SampleToPack): string {
  const safe = s.name.replace(/[^A-Za-z0-9 _.-]+/g, '').trim().replace(/\s+/g, '_').slice(0, 40) || 'sample'
  return `samples/${s.id}-${safe}.${EXT[s.type] ?? 'bin'}`
}

export async function packProject(project: Project, samples: SampleToPack[]): Promise<Uint8Array> {
  const files = samples.map((s) => ({ s, file: sampleFileName(s) }))
  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    project,
    samples: files.map(({ s, file }): FileSample => ({ id: s.id, name: s.name, type: s.type, file })),
  }
  const json = new TextEncoder().encode(JSON.stringify(manifest, null, 1))
  return createZip([{ name: PROJECT_FILE, data: json }, ...files.map(({ s, file }) => ({ name: file, data: s.bytes }))])
}

/**
 * Reads a project zip. Returns the raw project (validate it with
 * parseProject) and its samples. Throws ZipError with a user-facing message.
 */
export async function unpackProject(zip: Uint8Array): Promise<{ project: unknown; samples: UnpackedSample[] }> {
  const entries = await readZip(zip)
  // Accept project.json at the root or one folder down (zips made by hand often add a folder).
  const manifestEntry =
    entries.find((e) => e.name === PROJECT_FILE) ?? entries.find((e) => e.name.split('/').length === 2 && e.name.endsWith(`/${PROJECT_FILE}`))
  if (!manifestEntry) throw new ZipError("This zip doesn't contain a pixel-synth project (no project.json).")
  const prefix = manifestEntry.name.slice(0, -PROJECT_FILE.length)

  let manifest: { format?: unknown; formatVersion?: unknown; project?: unknown; samples?: unknown }
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data))
  } catch {
    throw new ZipError("The project file in this zip is damaged (it isn't valid JSON).")
  }
  if (manifest.format !== FORMAT) throw new ZipError("This zip doesn't contain a pixel-synth project.")
  if (typeof manifest.formatVersion === 'number' && manifest.formatVersion > FORMAT_VERSION) {
    throw new ZipError('This project was saved by a newer version of pixel-synth. Update the app to open it.')
  }

  const byName = new Map(entries.map((e) => [e.name, e.data]))
  const samples: UnpackedSample[] = []
  for (const raw of Array.isArray(manifest.samples) ? manifest.samples : []) {
    const s = raw as Partial<FileSample>
    if (typeof s?.id !== 'string' || typeof s.file !== 'string') continue
    const bytes = byName.get(prefix + s.file)
    if (!bytes) continue // listed but missing: the rows will show it as missing
    samples.push({ id: s.id, name: typeof s.name === 'string' ? s.name : 'Sample', type: typeof s.type === 'string' ? s.type : '', file: s.file, bytes })
  }
  return { project: manifest.project, samples }
}

/** Points kit rows and samplers at new sample ids (after import stored or matched them). */
export function remapSamples(p: Project, map: ReadonlyMap<string, string>): Project {
  const sound = <S extends { sampleId: string } | undefined>(s: S): S => (s && map.has(s.sampleId) ? { ...s, sampleId: map.get(s.sampleId)! } : s)
  return {
    ...p,
    tracks: p.tracks.map((t) =>
      t.kind === 'synth'
        ? {
            ...t,
            synth: sound(t.synth),
            ...(t.otherSounds ? { otherSounds: Object.fromEntries(Object.entries(t.otherSounds).map(([e, s]) => [e, sound(s)])) } : {}),
          }
        : t.kind !== 'drum'
        ? t
        : {
            ...t,
            rows: t.rows.map((r) =>
              r.source.kind === 'sample' && map.has(r.source.sampleId) ? { ...r, source: { kind: 'sample', sampleId: map.get(r.source.sampleId)! } } : r,
            ),
          },
    ),
  }
}

/** A safe file name (without extension) from the project name. */
export function fileBaseName(projectName: string): string {
  return projectName.replace(/[\\/:*?"<>|]+/g, '').trim() || 'project'
}

/** A file name for the project download. */
export function exportFileName(projectName: string): string {
  return `${fileBaseName(projectName)}.pixelsynth.zip`
}
