/**
 * Web MIDI input. Framework-agnostic: parses incoming messages into simple
 * events and tracks devices being plugged in and out.
 * Listens on all channels (omni).
 */

export type MidiEvent =
  | { type: 'noteon'; note: number; velocity: number } // velocity 0..1
  | { type: 'noteoff'; note: number }
  | { type: 'sustain'; on: boolean }
  | { type: 'allnotesoff' }
  /** A knob, fader or other controller (Milestone 22: knob learn). `channel` 0..15, `value` 0..127. */
  | { type: 'cc'; channel: number; cc: number; value: number }

export type MidiDevice = { id: string; name: string }

export const ALL_INPUTS = 'all'

const CC_SUSTAIN = 64
const CC_ALL_SOUND_OFF = 120
const CC_ALL_NOTES_OFF = 123

export function parseMidiMessage(data: Uint8Array): MidiEvent | null {
  if (data.length < 3) return null
  const kind = data[0] & 0xf0
  const [, a, b] = data
  switch (kind) {
    case 0x90:
      // Note-on with velocity 0 is a note-off by convention.
      return b === 0 ? { type: 'noteoff', note: a } : { type: 'noteon', note: a, velocity: b / 127 }
    case 0x80:
      return { type: 'noteoff', note: a }
    case 0xb0:
      if (a === CC_SUSTAIN) return { type: 'sustain', on: b >= 64 }
      if (a === CC_ALL_NOTES_OFF || a === CC_ALL_SOUND_OFF) return { type: 'allnotesoff' }
      return a < 120 ? { type: 'cc', channel: data[0] & 0x0f, cc: a, value: b } : null // 120+ are channel mode messages
    default:
      return null
  }
}

export class MidiUnavailableError extends Error {}

/** Does this browser have Web MIDI at all? (Safari doesn't; Milestone 24 hides MIDI there.) */
export const hasWebMidi = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator
export const NO_MIDI_NOTE = 'This browser has no MIDI: use Chrome, Edge or Firefox for a MIDI keyboard. MIDI files still work (Project menu).'

type Listener<T> = (value: T) => void

export class MidiInput {
  private readonly access: MIDIAccess
  private selected: string = ALL_INPUTS
  private attached = new Set<MIDIInput>()
  private eventListeners = new Set<Listener<MidiEvent>>()
  private deviceListeners = new Set<Listener<MidiDevice[]>>()

  private constructor(access: MIDIAccess) {
    this.access = access
    access.onstatechange = () => {
      this.reattach()
      const devices = this.devices()
      for (const l of this.deviceListeners) l(devices)
    }
    this.reattach()
  }

  /** Asks for MIDI permission. Call from a user gesture. */
  static async request(): Promise<MidiInput> {
    if (!('requestMIDIAccess' in navigator)) {
      throw new MidiUnavailableError(NO_MIDI_NOTE)
    }
    try {
      return new MidiInput(await navigator.requestMIDIAccess({ sysex: false }))
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === 'SecurityError' || err.name === 'NotAllowedError')
      throw new MidiUnavailableError(
        denied ? 'MIDI permission was denied. Allow it in the site settings and reload.' : `MIDI unavailable: ${String(err)}`,
      )
    }
  }

  devices(): MidiDevice[] {
    return [...this.access.inputs.values()]
      .filter((i) => i.state === 'connected')
      .map((i) => ({ id: i.id, name: i.name ?? 'Unknown device' }))
  }

  get selectedId(): string {
    return this.selected
  }

  select(id: string) {
    if (id === this.selected) return
    this.selected = id
    this.emit({ type: 'allnotesoff' })
    this.reattach()
  }

  subscribe(listener: Listener<MidiEvent>): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  subscribeDevices(listener: Listener<MidiDevice[]>): () => void {
    this.deviceListeners.add(listener)
    return () => this.deviceListeners.delete(listener)
  }

  dispose() {
    for (const input of this.attached) input.onmidimessage = null
    this.attached.clear()
    this.access.onstatechange = null
    this.eventListeners.clear()
    this.deviceListeners.clear()
  }

  private readonly onMessage = (e: MIDIMessageEvent) => {
    if (!e.data) return
    const event = parseMidiMessage(e.data)
    if (event) this.emit(event)
  }

  private emit(event: MidiEvent) {
    for (const l of this.eventListeners) l(event)
  }

  /** Listen to the inputs that should be active; drop the rest. */
  private reattach() {
    const wanted = new Set(
      [...this.access.inputs.values()].filter(
        (i) => i.state === 'connected' && (this.selected === ALL_INPUTS || i.id === this.selected),
      ),
    )

    // Check what we're attached to, not just what's listed: Chrome removes
    // unplugged ports from `inputs` instead of marking them disconnected.
    let lostActiveInput = false
    for (const input of this.attached) {
      if (wanted.has(input)) continue
      input.onmidimessage = null
      this.attached.delete(input)
      const stillListed = [...this.access.inputs.values()].includes(input)
      lostActiveInput ||= !stillListed || input.state !== 'connected'
    }
    for (const input of wanted) {
      if (this.attached.has(input)) continue
      input.onmidimessage = this.onMessage // also opens the port
      this.attached.add(input)
    }
    // An unplugged device can't send its note-offs, so release everything.
    if (lostActiveInput) this.emit({ type: 'allnotesoff' })
  }
}
