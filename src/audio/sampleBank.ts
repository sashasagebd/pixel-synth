/**
 * Decoded samples, ready to play. Decoding happens on demand (only samples a
 * kit uses, plus previews) and is cached, with a reversed copy made the first
 * time a row plays the sample backwards.
 */

import { sampleLibrary } from '../samples/library'

type Entry = { buffer: AudioBuffer; reversed?: AudioBuffer }

export class SampleBank {
  private readonly ctx: BaseAudioContext
  private readonly ready = new Map<string, Entry>()
  private readonly pending = new Map<string, Promise<Entry | undefined>>()

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx
  }

  /** The decoded buffer if it's ready (never waits: playback can't). */
  get(id: string, reversed = false): AudioBuffer | undefined {
    const e = this.ready.get(id)
    if (!e) return undefined
    if (!reversed) return e.buffer
    e.reversed ??= reverse(this.ctx, e.buffer)
    return e.reversed
  }

  /** Starts decoding if needed. Resolves to the buffer, or undefined if the sample is gone or broken. */
  load(id: string): Promise<AudioBuffer | undefined> {
    const have = this.ready.get(id)
    if (have) return Promise.resolve(have.buffer)
    let p = this.pending.get(id)
    if (!p) {
      p = (async () => {
        try {
          const bytes = await sampleLibrary.bytes(id)
          if (!bytes) return undefined
          const entry = { buffer: await this.ctx.decodeAudioData(bytes) }
          this.ready.set(id, entry)
          return entry
        } catch {
          return undefined
        } finally {
          this.pending.delete(id)
        }
      })()
      this.pending.set(id, p)
    }
    return p.then((e) => e?.buffer)
  }

  /** Frees samples no longer used (and not deleted mid-load). */
  keepOnly(ids: Set<string>) {
    for (const id of this.ready.keys()) if (!ids.has(id)) this.ready.delete(id)
  }
}

function reverse(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
  const out = new AudioBuffer({ length: buf.length, numberOfChannels: buf.numberOfChannels, sampleRate: ctx.sampleRate })
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const src = buf.getChannelData(ch)
    const dst = out.getChannelData(ch)
    for (let i = 0, n = src.length; i < n; i++) dst[i] = src[n - 1 - i]
  }
  return out
}
