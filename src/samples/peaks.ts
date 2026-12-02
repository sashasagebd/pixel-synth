/**
 * Waveform overviews for the trim editor: the loudest level in each slice of
 * a sample. Decoded straight from the stored file (no running audio needed)
 * and cached per sample.
 */

import { sampleLibrary } from './library'

export const PEAK_RESOLUTION = 1024

const cache = new Map<string, Promise<Float32Array | null>>()

export function samplePeaks(id: string): Promise<Float32Array | null> {
  let p = cache.get(id)
  if (!p) {
    p = (async () => {
      const bytes = await sampleLibrary.bytes(id)
      if (!bytes) return null
      try {
        const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes)
        return computePeaks(buf, PEAK_RESOLUTION)
      } catch {
        return null
      }
    })()
    cache.set(id, p)
  }
  return p
}

function computePeaks(buf: AudioBuffer, slices: number): Float32Array {
  const peaks = new Float32Array(slices)
  const per = buf.length / slices
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch)
    for (let i = 0; i < slices; i++) {
      let max = 0
      for (let j = Math.floor(i * per), end = Math.floor((i + 1) * per); j < end; j++) {
        const v = Math.abs(data[j])
        if (v > max) max = v
      }
      if (max > peaks[i]) peaks[i] = max
    }
  }
  // Normalize so quiet samples are still visible.
  let top = 0
  for (const v of peaks) top = Math.max(top, v)
  if (top > 0) for (let i = 0; i < slices; i++) peaks[i] /= top
  return peaks
}
