/**
 * MP3 encoding with LAME (LGPL-3.0, @breezystack/lamejs). This module is only
 * imported when someone exports an MP3, so the encoder (about 60 KB gzipped)
 * is a separate file that never affects page load. Encodes in chunks and
 * yields between them, so the page stays responsive.
 */

import { Mp3Encoder } from '@breezystack/lamejs'
import { toInt16 } from './wav'

const FRAME = 1152 // samples per MP3 frame
const FRAMES_PER_CHUNK = 64

export async function encodeMp3(
  channels: readonly Float32Array[],
  sampleRate: number,
  kbps = 192,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const enc = new Mp3Encoder(2, sampleRate, kbps)
  const [l, r] = [channels[0], channels[1] ?? channels[0]]
  const parts: Uint8Array[] = []
  const step = FRAME * FRAMES_PER_CHUNK
  for (let i = 0; i < l.length; i += step) {
    const n = Math.min(step, l.length - i)
    const left = new Int16Array(n)
    const right = new Int16Array(n)
    for (let j = 0; j < n; j++) {
      left[j] = toInt16(l[i + j])
      right[j] = toInt16(r[i + j])
    }
    const out = enc.encodeBuffer(left, right)
    if (out.length) parts.push(new Uint8Array(out))
    onProgress?.(Math.min(1, (i + n) / l.length))
    await new Promise((res) => setTimeout(res, 0)) // let the page breathe
  }
  const last = enc.flush()
  if (last.length) parts.push(new Uint8Array(last))
  const total = parts.reduce((s, p) => s + p.length, 0)
  const mp3 = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    mp3.set(p, at)
    at += p.length
  }
  return mp3
}
