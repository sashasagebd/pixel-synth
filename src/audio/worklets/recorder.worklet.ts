/// <reference lib="webworker" />
// Runs on the audio rendering thread. Records its input between two exact
// frames (in-time takes) or from "now" until told to stop (free takes), and
// posts the audio to the main thread when done. Idle costs nothing.

declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void

export type RecorderCommand =
  /** `from`/`to`: absolute frames; null `from` = start now, null `to` = until 'stop'. */
  | { type: 'start'; from: number | null; to: number | null; channels: 1 | 2; maxFrames: number }
  | { type: 'stop' } // end a take at the current frame
  | { type: 'cancel' } // drop it
export type RecorderResult = { type: 'done'; channels: Float32Array[]; frames: number }

const CHUNK = 1 << 16 // frames per stored chunk (~1.4 s at 48 kHz)

type Take = {
  from: number | null
  to: number | null
  maxFrames: number
  channels: number
  chunks: Float32Array[][] // [chunk][channel]
  frames: number
  stopRequested: boolean
}

class RecorderProcessor extends AudioWorkletProcessor {
  private take: Take | null = null

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<RecorderCommand>) => {
      const m = e.data
      if (m.type === 'start') {
        this.take = { from: m.from, to: m.to, maxFrames: m.maxFrames, channels: m.channels, chunks: [], frames: 0, stopRequested: false }
      } else if (m.type === 'stop' && this.take) {
        this.take.stopRequested = true
      } else if (m.type === 'cancel') {
        this.take = null
      }
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const t = this.take
    if (!t) return true
    const input = inputs[0] ?? []
    const n = input[0]?.length ?? 128
    const block = currentFrame
    if (t.from === null) t.from = block
    if (t.stopRequested && t.to === null) t.to = Math.max(block, t.from)
    const end = Math.min(t.to ?? Infinity, t.from + t.maxFrames)

    const lo = Math.max(block, t.from)
    const hi = Math.min(block + n, end)
    for (let f = lo; f < hi; ) {
      const at = t.frames % CHUNK
      if (at === 0) t.chunks.push(Array.from({ length: t.channels }, () => new Float32Array(CHUNK)))
      const count = Math.min(hi - f, CHUNK - at)
      const chunk = t.chunks[t.chunks.length - 1]
      for (let c = 0; c < t.channels; c++) {
        const src = input[c] ?? input[0] // a mono input feeds both channels
        if (src) chunk[c].set(src.subarray(f - block, f - block + count), at)
      }
      t.frames += count
      f += count
    }

    if (block + n >= end) this.finish(t)
    return true
  }

  private finish(t: Take) {
    this.take = null
    const channels = Array.from({ length: t.channels }, (_, c) => {
      const out = new Float32Array(t.frames)
      t.chunks.forEach((chunk, i) => out.set(chunk[c].subarray(0, Math.min(CHUNK, t.frames - i * CHUNK)), i * CHUNK))
      return out
    })
    const result: RecorderResult = { type: 'done', channels, frames: t.frames }
    this.port.postMessage(result, channels.map((c) => c.buffer))
  }
}

registerProcessor('recorder', RecorderProcessor)
