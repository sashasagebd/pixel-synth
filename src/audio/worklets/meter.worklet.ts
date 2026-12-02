/// <reference lib="webworker" />
// Runs on the audio rendering thread. Computes peak and RMS over ~30 ms
// windows and posts them to the main thread for the level meter.

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(
  name: string,
  ctor: new () => AudioWorkletProcessor,
): void

const WINDOW_SECONDS = 1 / 30

class MeterProcessor extends AudioWorkletProcessor {
  private peak = 0
  private sumSquares = 0
  private count = 0
  private readonly windowSize = Math.round(sampleRate * WINDOW_SECONDS)

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]
    if (input && input.length > 0) {
      const frames = input[0].length
      for (let i = 0; i < frames; i++) {
        // Max across channels per frame.
        let s = 0
        for (const ch of input) {
          const v = Math.abs(ch[i])
          if (v > s) s = v
        }
        if (s > this.peak) this.peak = s
        this.sumSquares += s * s
      }
      this.count += frames
    }

    if (this.count >= this.windowSize) {
      this.port.postMessage({
        peak: this.peak,
        rms: Math.sqrt(this.sumSquares / this.count),
      })
      this.peak = 0
      this.sumSquares = 0
      this.count = 0
    }
    return true
  }
}

registerProcessor('meter', MeterProcessor)
