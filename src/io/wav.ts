/** 16-bit PCM WAV encoding. Pure, so it's tested on its own. */

export function encodeWav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const n = channels[0]?.length ?? 0
  const ch = channels.length
  const dataBytes = n * ch * 2
  const out = new Uint8Array(44 + dataBytes)
  const v = new DataView(out.buffer)
  const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataBytes, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, ch, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * ch * 2, true) // bytes per second
  v.setUint16(32, ch * 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  str(36, 'data')
  v.setUint32(40, dataBytes, true)
  let at = 44
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      v.setInt16(at, toInt16(channels[c][i]), true)
      at += 2
    }
  }
  return out
}

/** Float sample (-1..1) to 16-bit, clamped. */
export function toInt16(x: number): number {
  const c = x > 1 ? 1 : x < -1 ? -1 : x || 0 // NaN becomes silence
  return Math.round(c < 0 ? c * 0x8000 : c * 0x7fff)
}
