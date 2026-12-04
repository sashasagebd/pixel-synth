/**
 * DETECT for the sampler's ROOT (Milestone 23): guesses a sample's pitch as
 * a MIDI note. Normalized autocorrelation (McLeod's method) over a quarter
 * second after the attack; returns null when the sound isn't clearly pitched
 * (drums, noise, chords). Pure, so it's tested on its own.
 */

const MIN_HZ = 40
const MAX_HZ = 2000
const WINDOW_S = 0.25
const SKIP_S = 0.05 // past the attack, where the pitch settles
const CLARITY = 0.8 // how periodic it must be to trust the guess

export function detectPitch(data: Float32Array, sampleRate: number): number | null {
  const start = Math.min(Math.round(SKIP_S * sampleRate), Math.max(0, data.length - Math.round(WINDOW_S * sampleRate)))
  const n = Math.min(Math.round(WINDOW_S * sampleRate), data.length - start)
  const minLag = Math.floor(sampleRate / MAX_HZ)
  const maxLag = Math.min(Math.ceil(sampleRate / MIN_HZ), Math.floor(n / 2))
  if (maxLag <= minLag + 2) return null
  const x = data.subarray(start, start + n)
  const nsdf = new Float32Array(maxLag + 1)
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acf = 0
    let energy = 0
    for (let i = 0; i + lag < n; i++) {
      acf += x[i] * x[i + lag]
      energy += x[i] * x[i] + x[i + lag] * x[i + lag]
    }
    nsdf[lag] = energy > 0 ? (2 * acf) / energy : 0
  }
  // Peaks between zero crossings; the first one close to the highest is the period (avoids octave errors).
  let best = 0
  const peaks: number[] = []
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (nsdf[lag] > 0 && nsdf[lag] >= nsdf[lag - 1] && nsdf[lag] > nsdf[lag + 1]) {
      peaks.push(lag)
      best = Math.max(best, nsdf[lag])
    }
  }
  if (best < CLARITY) return null
  const lag = peaks.find((l) => nsdf[l] >= 0.9 * best)!
  // Between samples: a parabola through the peak and its neighbours.
  const [a, b, c] = [nsdf[lag - 1], nsdf[lag], nsdf[lag + 1]]
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1)
  const hz = sampleRate / (lag + shift)
  return Math.round(69 + 12 * Math.log2(hz / 440))
}

/** Mixes a decoded sample's channels down for detection. */
export function monoOf(buffer: AudioBuffer): Float32Array {
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0)
  const out = new Float32Array(buffer.length)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch)
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buffer.numberOfChannels
  }
  return out
}
