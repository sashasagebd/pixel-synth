/**
 * Minimal zip reader and writer using the platform's own deflate streams
 * (CompressionStream / DecompressionStream). Enough for project files:
 * stored and deflated entries, UTF-8 names, no zip64, no encryption.
 * The reader checks sizes and CRCs and refuses anything suspicious.
 */

export type ZipEntry = { name: string; data: Uint8Array }

export class ZipError extends Error {}

export type ZipLimits = { maxEntries: number; maxTotalBytes: number }
export const DEFAULT_LIMITS: ZipLimits = { maxEntries: 2000, maxTotalBytes: 1024 * 1024 * 1024 }

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_END = 0x06054b50
const STORE = 0
const DEFLATE = 8
const FLAG_ENCRYPTED = 0x0001
const FLAG_UTF8 = 0x0800
// 1 Jan 2025, 00:00, in DOS format (zip's timestamps; the value doesn't matter to us).
const DOS_TIME = 0
const DOS_DATE = ((2025 - 1980) << 9) | (1 << 5) | 1

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Inflates, refusing to produce more than `limit` bytes (guards against zip bombs). */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > limit) throw new ZipError('A file in the zip is larger than it claims to be.')
      chunks.push(value)
    }
  } catch (e) {
    await reader.cancel().catch(() => {})
    throw e instanceof ZipError ? e : new ZipError('A file in the zip is damaged and could not be unpacked.')
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

export async function createZip(entries: ZipEntry[]): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const e of entries) {
    const name = enc.encode(e.name)
    const crc = crc32(e.data)
    const packed = await deflate(e.data)
    // Already-compressed audio (MP3, OGG) doesn't shrink: store it as is.
    const [method, body] = packed.length < e.data.length ? [DEFLATE, packed] : [STORE, e.data]

    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, SIG_LOCAL, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, FLAG_UTF8, true)
    lv.setUint16(8, method, true)
    lv.setUint16(10, DOS_TIME, true)
    lv.setUint16(12, DOS_DATE, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, e.data.length, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)

    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, SIG_CENTRAL, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, FLAG_UTF8, true)
    cv.setUint16(10, method, true)
    cv.setUint16(12, DOS_TIME, true)
    cv.setUint16(14, DOS_DATE, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, e.data.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    central.set(name, 46)

    locals.push(local, body)
    centrals.push(central)
    offset += local.length + body.length
  }

  const cdSize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, SIG_END, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)

  const out = new Uint8Array(offset + cdSize + end.length)
  let at = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at)
    at += part.length
  }
  return out
}

export async function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_LIMITS): Promise<ZipEntry[]> {
  const notZip = () => new ZipError("This file isn't a zip, or it's damaged.")
  if (bytes.length < 22) throw notZip()
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // The end record is in the last 22 bytes plus an optional comment of up to 64 KB.
  let endAt = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === SIG_END) {
      endAt = i
      break
    }
  }
  if (endAt < 0) throw notZip()
  const count = v.getUint16(endAt + 10, true)
  const cdSize = v.getUint32(endAt + 12, true)
  const cdOffset = v.getUint32(endAt + 16, true)
  if (count > limits.maxEntries) throw new ZipError('The zip has too many files.')
  if (cdOffset + cdSize > endAt) throw notZip()

  const dec = new TextDecoder()
  const entries: ZipEntry[] = []
  let total = 0
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > endAt || v.getUint32(p, true) !== SIG_CENTRAL) throw notZip()
    const flags = v.getUint16(p + 8, true)
    const method = v.getUint16(p + 10, true)
    const crc = v.getUint32(p + 16, true)
    const csize = v.getUint32(p + 20, true)
    const usize = v.getUint32(p + 24, true)
    const nameLen = v.getUint16(p + 28, true)
    const extraLen = v.getUint16(p + 30, true)
    const commentLen = v.getUint16(p + 32, true)
    const localAt = v.getUint32(p + 42, true)
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen

    if (flags & FLAG_ENCRYPTED) throw new ZipError('Encrypted zips are not supported.')
    if (csize === 0xffffffff || usize === 0xffffffff) throw new ZipError('Very large (zip64) zips are not supported.')
    if (method !== STORE && method !== DEFLATE) throw new ZipError(`"${name}" uses a compression method that isn't supported.`)
    total += usize
    if (total > limits.maxTotalBytes) throw new ZipError('The zip unpacks to more data than allowed.')
    if (name.endsWith('/')) continue // folder entry

    if (localAt + 30 > bytes.length || v.getUint32(localAt, true) !== SIG_LOCAL) throw notZip()
    const dataAt = localAt + 30 + v.getUint16(localAt + 26, true) + v.getUint16(localAt + 28, true)
    if (dataAt + csize > bytes.length) throw notZip()
    const raw = bytes.subarray(dataAt, dataAt + csize)
    const data = method === STORE ? raw.slice() : await inflate(raw, usize)
    if (data.length !== usize || crc32(data) !== crc) throw new ZipError(`"${name}" in the zip is damaged.`)
    entries.push({ name, data })
  }
  return entries
}
