/**
 * The sample library: imported audio files, kept in IndexedDB so they survive
 * reloads. The UI subscribes with useSamples(); audio reads bytes on demand.
 */

import { useSyncExternalStore } from 'react'
import { DATA, get, getAll, META, putAll, removeFrom } from './db'

export const MAX_SAMPLE_SECONDS = 120
const MAX_FILE_BYTES = 200 * 1024 * 1024 // refuse before even decoding

export type SampleMeta = {
  id: string
  name: string
  type: string // MIME type of the original file
  size: number // bytes of the original file
  duration: number // seconds
  channels: number
  added: number // ms timestamp
  /** SHA-256 of the file, to spot duplicates (missing on samples imported before Milestone 7). */
  hash?: string
}

type SampleData = { id: string; bytes: ArrayBuffer }

export class ImportError extends Error {}

let samples: SampleMeta[] = []
let loaded = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const setSamples = (next: SampleMeta[]) => {
  samples = next
  emit()
}

const formatSeconds = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** Decodes to check the file is audio and get its length; doesn't need audio to be started. */
async function probe(name: string, bytes: ArrayBuffer): Promise<{ duration: number; channels: number }> {
  const ctx = new OfflineAudioContext(1, 1, 44100)
  try {
    // decodeAudioData takes ownership of the buffer, so give it a copy.
    const buf = await ctx.decodeAudioData(bytes.slice(0))
    return { duration: buf.duration, channels: buf.numberOfChannels }
  } catch {
    throw new ImportError(`Couldn't read ${name} as audio. Try WAV, MP3 or OGG.`)
  }
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const baseName = (file: string) => file.replace(/\.[^.]+$/, '').slice(0, 32) || 'Sample'

/** Asks the browser not to clear our storage when space runs low. Best effort. */
async function persistStorage() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch {
    /* not supported: storage may be cleared under pressure */
  }
}

export const sampleLibrary = {
  get: () => samples,
  isLoaded: () => loaded,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },

  async load() {
    try {
      const all = await getAll<SampleMeta>(META)
      setSamples(all.sort((a, b) => a.added - b.added))
    } finally {
      loaded = true
      emit()
    }
  },

  find: (id: string) => samples.find((s) => s.id === id),

  /** Imports one file. Throws ImportError with a message for the user. */
  async import(file: File): Promise<SampleMeta> {
    if (file.size > MAX_FILE_BYTES) throw new ImportError(`${file.name} is too large (over 200 MB).`)
    return sampleLibrary.importBytes(file.name, baseName(file.name), file.type, await file.arrayBuffer())
  },

  /**
   * Imports audio bytes (from a file or a project zip) with the same checks.
   * `label` names the source in error messages.
   */
  async importBytes(label: string, name: string, type: string, bytes: ArrayBuffer): Promise<SampleMeta> {
    if (bytes.byteLength > MAX_FILE_BYTES) throw new ImportError(`${label} is too large (over 200 MB).`)
    const { duration, channels } = await probe(label, bytes)
    if (duration > MAX_SAMPLE_SECONDS) {
      throw new ImportError(`${label} is ${formatSeconds(duration)} long; samples can be up to ${formatSeconds(MAX_SAMPLE_SECONDS)}.`)
    }
    const meta: SampleMeta = {
      id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      name: name.slice(0, 32) || 'Sample',
      type: type || 'audio/*',
      size: bytes.byteLength,
      duration,
      channels,
      added: Date.now(),
      hash: await sha256(bytes),
    }
    await putAll([
      { store: META, value: meta },
      { store: DATA, value: { id: meta.id, bytes } satisfies SampleData },
    ])
    setSamples([...samples, meta])
    void persistStorage()
    return meta
  },

  /** A library sample with exactly these bytes, if any. Fills in missing fingerprints as it goes. */
  async findDuplicate(bytes: ArrayBuffer): Promise<SampleMeta | undefined> {
    const hash = await sha256(bytes)
    for (const s of samples) {
      let h = s.hash
      if (!h) {
        const b = await sampleLibrary.bytes(s.id)
        if (!b) continue
        h = await sha256(b)
        const next = { ...s, hash: h }
        await putAll([{ store: META, value: next }])
        samples = samples.map((x) => (x.id === s.id ? next : x))
      }
      if (h === hash) return samples.find((x) => x.id === s.id)
    }
    return undefined
  },

  async rename(id: string, name: string) {
    const s = samples.find((x) => x.id === id)
    const clean = name.trim().slice(0, 32)
    if (!s || !clean || clean === s.name) return
    const next = { ...s, name: clean }
    await putAll([{ store: META, value: next }])
    setSamples(samples.map((x) => (x.id === id ? next : x)))
  },

  async remove(id: string) {
    await removeFrom([META, DATA], id)
    setSamples(samples.filter((s) => s.id !== id))
  },

  /** The original file bytes (a fresh copy each call). */
  async bytes(id: string): Promise<ArrayBuffer | undefined> {
    return (await get<SampleData>(DATA, id))?.bytes
  },
}

export function useSamples(): SampleMeta[] {
  return useSyncExternalStore(sampleLibrary.subscribe, sampleLibrary.get)
}

export function useSamplesLoaded(): boolean {
  return useSyncExternalStore(sampleLibrary.subscribe, sampleLibrary.isLoaded)
}

/** Space used and available for this site, if the browser says. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate()
    return e?.usage !== undefined && e.quota !== undefined ? { usage: e.usage, quota: e.quota } : null
  } catch {
    return null
  }
}

/** Short sounds in seconds ("0.50s"), longer ones as m:ss. */
export const formatDuration = (s: number) => (s < 10 ? `${s.toFixed(2)}s` : formatSeconds(s))

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}
