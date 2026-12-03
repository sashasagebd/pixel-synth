/// <reference lib="webworker" />
// Runs on the audio rendering thread: the master limiter (Milestone 16).
// The maths is in limiterCore.ts. Posts the largest turn-down every ~50 ms,
// for the LIMIT light. On or off: `processorOptions.enabled` at the start
// (offline renders start before a message would arrive), then `port` messages.

import { LimiterCore } from '../limiterCore.ts'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: { processorOptions?: { enabled?: boolean } })
}
declare function registerProcessor(name: string, ctor: new (options?: { processorOptions?: { enabled?: boolean } }) => AudioWorkletProcessor): void

const REPORT_SECONDS = 0.05

class LimiterProcessor extends AudioWorkletProcessor {
  private readonly core = new LimiterCore(sampleRate)
  private most = 1
  private count = 0
  private readonly every = Math.round(sampleRate * REPORT_SECONDS)

  constructor(options?: { processorOptions?: { enabled?: boolean } }) {
    super(options)
    this.core.enabled = options?.processorOptions?.enabled !== false
    this.port.onmessage = (e: MessageEvent<{ enabled: boolean }>) => {
      this.core.enabled = e.data.enabled
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0]
    const frames = output[0]?.length ?? 128
    this.most = Math.max(this.most, this.core.process(inputs[0] ?? [], output, frames))
    this.count += frames
    if (this.count >= this.every) {
      this.port.postMessage({ reduction: this.most })
      this.most = 1
      this.count = 0
    }
    return true
  }
}

registerProcessor('limiter', LimiterProcessor)
