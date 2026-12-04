/**
 * Standard MIDI files (Milestone 22): just the notes, the tempo and track
 * names. Writes format 1 (a tempo track, then one track per part); reads
 * formats 0, 1 and 2, splitting tracks that use several channels into one
 * part per channel. Pure, so it's tested on its own.
 */

/** A note: start and length in the file's ticks, velocity 0..1. */
export type MidiNote = { tick: number; duration: number; pitch: number; velocity: number }
/** `channel` 0..15; 9 is drums (General MIDI channel 10). */
export type MidiPart = { name: string; channel: number; notes: MidiNote[] }
export type MidiSong = { ppq: number; bpm: number; parts: MidiPart[] }

export class MidiFileError extends Error {}

const DEFAULT_BPM = 120

// --- Writing ---

function vlq(n: number): number[] {
  const bytes = [n & 0x7f]
  for (n >>>= 7; n > 0; n >>>= 7) bytes.unshift((n & 0x7f) | 0x80)
  return bytes
}

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f)
const chunk = (id: string, data: number[]) => [...ascii(id), ...u32(data.length), ...data]

/** Timed events to a track chunk: delta times, then the end-of-track event. */
function trackChunk(events: { tick: number; order: number; bytes: number[] }[]): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const data: number[] = []
  let last = 0
  for (const e of events) {
    data.push(...vlq(e.tick - last), ...e.bytes)
    last = e.tick
  }
  data.push(0, 0xff, 0x2f, 0x00)
  return chunk('MTrk', data)
}

export function writeMidi(song: MidiSong): Uint8Array {
  const tempo = Math.round(60_000_000 / song.bpm)
  const conductor = trackChunk([
    { tick: 0, order: 0, bytes: [0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff] },
    { tick: 0, order: 1, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] }, // 4/4
  ])
  const tracks = song.parts.map((part) => {
    const name = ascii(part.name).slice(0, 127)
    const ch = part.channel & 0x0f
    const events = [{ tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(name.length), ...name] }]
    for (const n of part.notes) {
      const tick = Math.max(0, Math.round(n.tick))
      const end = tick + Math.max(1, Math.round(n.duration))
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)))
      events.push({ tick, order: 2, bytes: [0x90 | ch, n.pitch & 0x7f, vel] })
      events.push({ tick: end, order: 1, bytes: [0x80 | ch, n.pitch & 0x7f, 0] }) // offs before ons at the same tick
    }
    return trackChunk(events)
  })
  const header = chunk('MThd', [0, 1, ...u32(song.parts.length + 1).slice(2), (song.ppq >> 8) & 0x7f, song.ppq & 0xff])
  return new Uint8Array([...header, ...conductor, ...tracks.flat()])
}

// --- Reading ---

const BAD = "This isn't a MIDI file that can be read (it may be damaged)."

export function readMidi(bytes: Uint8Array): MidiSong {
  let pos = 0
  const need = (n: number) => {
    if (pos + n > bytes.length) throw new MidiFileError(BAD)
  }
  const id = () => (need(4), String.fromCharCode(...bytes.subarray(pos, (pos += 4))))
  const u32r = () => (need(4), ((bytes[pos++] << 24) | (bytes[pos++] << 16) | (bytes[pos++] << 8) | bytes[pos++]) >>> 0)
  const u16r = () => (need(2), (bytes[pos++] << 8) | bytes[pos++])

  if (bytes.length < 14 || id() !== 'MThd') throw new MidiFileError("This isn't a MIDI file (.mid).")
  const headerLen = u32r()
  const start = pos
  u16r() // format: 0, 1 and 2 are all read as a set of tracks
  const count = u16r()
  const division = u16r()
  if (division & 0x8000) throw new MidiFileError("This MIDI file is timed in SMPTE frames, which isn't supported. Save it with beats (PPQ) timing.")
  const ppq = division || 96
  pos = start + headerLen

  let bpm = 0
  const parts: MidiPart[] = []
  for (let t = 0; t < count && pos < bytes.length; t++) {
    const kind = id()
    const len = u32r()
    need(len)
    const end = pos + len
    if (kind !== 'MTrk') {
      pos = end // unknown chunk: skip
      continue
    }
    let tick = 0
    let status = 0
    let name = ''
    const open = new Map<number, { tick: number; velocity: number }[]>() // channel * 128 + pitch
    const byChannel = new Map<number, MidiNote[]>()
    const close = (key: number, at: number) => {
      const started = open.get(key)?.shift()
      if (!started) return
      const ch = key >> 7
      if (!byChannel.has(ch)) byChannel.set(ch, [])
      byChannel.get(ch)!.push({ tick: started.tick, duration: Math.max(1, at - started.tick), pitch: key & 0x7f, velocity: started.velocity })
    }
    const vlqr = () => {
      let n = 0
      for (let i = 0; i < 4; i++) {
        if (pos >= end) throw new MidiFileError(BAD)
        const b = bytes[pos++]
        n = (n << 7) | (b & 0x7f)
        if (!(b & 0x80)) return n
      }
      throw new MidiFileError(BAD)
    }
    while (pos < end) {
      tick += vlqr()
      if (pos >= end) throw new MidiFileError(BAD)
      let b = bytes[pos]
      if (b & 0x80) pos++
      else if (status) b = status // running status
      else throw new MidiFileError(BAD)
      if (b === 0xff) {
        const type = bytes[pos++]
        const l = vlqr()
        if (pos + l > end) throw new MidiFileError(BAD)
        if (type === 0x03 && !name) name = String.fromCharCode(...bytes.subarray(pos, pos + l)).replace(/[^\x20-\x7e]/g, '').trim()
        if (type === 0x51 && l === 3 && !bpm) bpm = 60_000_000 / ((bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2])
        pos += l
        continue
      }
      if (b === 0xf0 || b === 0xf7) {
        pos += vlqr() // system exclusive: skip
        continue
      }
      status = b
      const type = b & 0xf0
      const ch = b & 0x0f
      const dataLen = type === 0xc0 || type === 0xd0 ? 1 : 2
      if (pos + dataLen > end) throw new MidiFileError(BAD)
      const d1 = bytes[pos] & 0x7f
      const d2 = dataLen === 2 ? bytes[pos + 1] & 0x7f : 0
      pos += dataLen
      const key = ch * 128 + d1
      if (type === 0x90 && d2 > 0) {
        if (!open.has(key)) open.set(key, [])
        open.get(key)!.push({ tick, velocity: d2 / 127 })
      } else if (type === 0x80 || type === 0x90) close(key, tick)
    }
    for (const key of [...open.keys()]) while (open.get(key)?.length) close(key, tick) // notes left on end with the track
    const channels = [...byChannel.keys()].sort((a, b) => a - b)
    for (const ch of channels) {
      const notes = byChannel.get(ch)!.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
      parts.push({ name: channels.length > 1 || !name ? `${name || 'MIDI'} ${ch + 1}`.trim() : name, channel: ch, notes })
    }
    pos = end
  }
  return { ppq, bpm: bpm > 0 ? Math.round(bpm * 100) / 100 : DEFAULT_BPM, parts }
}
