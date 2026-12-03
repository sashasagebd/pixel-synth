import { defaultSynth, type SynthParams } from '../state/sound'
import { type Glide, glideAt } from './mono'

/** What any synth engine offers, so a second engine (FM, wavetable) can slot in. */
export interface SynthEngine {
  noteOn(note: number, velocity?: number, time?: number): void
  noteOff(note: number, time?: number): void
  /**
   * Plays a note of known length at an exact time (sequencer). Independent of
   * live notes. `glide`: in mono, glide in from the previous note instead of restarting.
   */
  trigger(note: number, velocity: number, time: number, duration: number, glide?: boolean): void
  /** Silences sequenced notes, including ones booked for the near future. */
  stopTriggered(): void
  /** While on, note-offs are deferred until the pedal is released. */
  setSustain(on: boolean): void
  allNotesOff(): void
}

/** `pitch`: the oscillators' latest glide (or steady pitch), to know the frequency at any moment. */
type Voice = { oscs: OscillatorNode[]; amp: GainNode; filter: BiquadFilterNode; cutoff: number; pitch: Glide }

/** The one sounding voice of a mono part (sequencer or live), and until when it's booked to sound. */
type MonoVoice = { voice: Voice; end: number }

const MAX_VOICES = 8
const VOICE_LEVEL = 0.3 // per voice at full velocity; leaves headroom for chords
const ENV_OCTAVES = 4 // filter envelope amount 1.0 = sweep 4 octaves
const CUT_S = 0.005 // mono: how fast a note is cut when the next one starts without gliding
const LEGATO_SLACK_S = 0.002 // timing rounding allowed when checking a glide joins up
const MIN_HZ = 20
const MAX_HZ = 20000

export function midiToHz(note: number): number {
  return 440 * 2 ** ((note - 69) / 12)
}

const clampHz = (f: number) => Math.min(MAX_HZ, Math.max(MIN_HZ, f))

/** Soft-clipping curve for the drive stage; null (bypass) at zero drive. */
export function driveCurve(amount: number): Float32Array<ArrayBuffer> | null {
  if (amount <= 0) return null
  const k = 1 + amount * 30
  const n = 1024
  const curve = new Float32Array(n)
  const norm = Math.tanh(k)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(k * x) / norm
  }
  return curve
}

/**
 * Subtractive synth: two slightly detuned oscillators -> lowpass filter with
 * its own envelope -> amp envelope; all voices -> drive -> out. Settings
 * apply to notes started after a change.
 *
 * Polyphonic by default. In mono (Milestone 10) the sequencer and the
 * keyboard each play one voice at a time: a new note cuts the last one, or
 * glides its pitch without restarting the envelopes (sequencer slides; keys
 * pressed while another is held, with last-note priority).
 */
export class SubtractiveSynth implements SynthEngine {
  private params: SynthParams
  private voices = new Map<number, Voice>()
  private sustainOn = false
  private sustained = new Set<number>()
  private triggered = new Set<Voice>()
  /** Mono: the sequencer's voice, and the keyboard's voice with the keys held (newest last). */
  private seqMono: MonoVoice | null = null
  private liveMono: MonoVoice | null = null
  private held: number[] = []
  private readonly ctx: BaseAudioContext
  private readonly bus: GainNode
  private readonly shaper: WaveShaperNode
  private readonly makeup: GainNode

  constructor(ctx: BaseAudioContext, out: AudioNode, params: SynthParams = defaultSynth()) {
    this.ctx = ctx
    this.params = params
    this.bus = new GainNode(ctx)
    this.shaper = new WaveShaperNode(ctx, { oversample: '2x' })
    this.makeup = new GainNode(ctx)
    this.bus.connect(this.shaper).connect(this.makeup).connect(out)
    this.setParams(params)
  }

  setParams(p: SynthParams) {
    const driveChanged = p.drive !== this.params.drive || this.shaper.curve === null
    if (p.mono !== this.params.mono) this.allNotesOff() // switching modes: start clean
    this.params = p
    if (driveChanged) {
      this.shaper.curve = driveCurve(p.drive)
      // Drive makes things louder; bring the level back down a little.
      this.makeup.gain.value = 1 / (1 + p.drive * 1.5)
    }
  }

  noteOn(note: number, velocity = 0.8, time = this.ctx.currentTime) {
    if (this.params.mono) return this.monoNoteOn(note, velocity, time)
    this.sustained.delete(note)
    this.release(note, time) // retrigger
    if (this.voices.size >= MAX_VOICES) {
      // Steal the oldest voice (Map preserves insertion order).
      const oldest = this.voices.keys().next().value
      if (oldest !== undefined) {
        this.sustained.delete(oldest)
        this.release(oldest, time)
      }
    }

    this.voices.set(note, this.createVoice(note, velocity, time))
  }

  trigger(note: number, velocity: number, time: number, duration: number, glide = false) {
    if (this.params.mono) return this.monoTrigger(note, velocity, time, duration, glide)
    const v = this.createVoice(note, velocity, time)
    this.triggered.add(v)
    this.releaseVoice(v, time + duration)
    v.oscs[0].addEventListener('ended', () => this.triggered.delete(v))
  }

  stopTriggered() {
    const now = this.ctx.currentTime
    for (const v of this.triggered) this.releaseVoice(v, now, 0.01)
    this.triggered.clear()
    this.seqMono = null
  }

  /** Sequencer, mono: glide the sounding voice to `note`, or cut it and start fresh. */
  private monoTrigger(note: number, velocity: number, time: number, duration: number, glide: boolean) {
    const m = this.seqMono
    if (glide && m && m.end >= time - LEGATO_SLACK_S) {
      this.glideTo(m.voice, note, time)
    } else {
      if (m) this.releaseVoice(m.voice, time, CUT_S)
      const voice = this.createVoice(note, velocity, time)
      this.triggered.add(voice)
      voice.oscs[0].addEventListener('ended', () => {
        this.triggered.delete(voice)
        if (this.seqMono?.voice === voice) this.seqMono = null
      })
      this.seqMono = { voice, end: time }
    }
    this.seqMono!.end = time + duration
    this.releaseVoice(this.seqMono!.voice, time + duration)
  }

  /** Keyboard, mono: last note wins; a key pressed while another is held glides to it (legato). */
  private monoNoteOn(note: number, velocity: number, time: number) {
    this.sustained.delete(note)
    const legato = this.held.length > 0 && this.liveMono !== null
    this.held = [...this.held.filter((n) => n !== note), note]
    if (legato) return this.glideTo(this.liveMono!.voice, note, time)
    if (this.liveMono) this.releaseVoice(this.liveMono.voice, time, CUT_S)
    this.liveMono = { voice: this.createVoice(note, velocity, time), end: Infinity }
  }

  /** Keyboard, mono: releasing the newest key goes back to the one still held, or ends the note. */
  private monoNoteOff(note: number, time: number) {
    const wasNewest = this.held[this.held.length - 1] === note
    this.held = this.held.filter((n) => n !== note)
    if (!this.liveMono || !wasNewest) return
    const back = this.held[this.held.length - 1]
    if (back !== undefined) return this.glideTo(this.liveMono.voice, back, time)
    this.releaseVoice(this.liveMono.voice, time)
    this.liveMono = null
  }

  /** Slides a sounding voice to another pitch over the GLIDE time, keeping its envelopes going. */
  private glideTo(v: Voice, note: number, time: number) {
    const target = midiToHz(note) * 2 ** this.params.octave
    // Undo a release booked for this moment (the note being glided from was due to end here).
    v.amp.gain.cancelAndHoldAtTime(time)
    v.filter.frequency.cancelAndHoldAtTime(time)
    // Start from the exact pitch at `time` (mid-glide if the last one hasn't finished).
    const from = glideAt(v.pitch, time)
    v.pitch = { from, to: target, start: time, end: time + this.params.glide }
    for (const o of v.oscs) {
      o.frequency.cancelScheduledValues(time)
      o.frequency.setValueAtTime(from, time)
      o.frequency.exponentialRampToValueAtTime(target, v.pitch.end)
      o.stop(time + 3600) // replaces the stop booked with the release; the next release books a new one
    }
  }

  private createVoice(note: number, velocity: number, time: number): Voice {
    const p = this.params
    const freq = midiToHz(note) * 2 ** p.octave
    // Two oscillators detuned apart for width; one when detune is zero.
    const detunes = p.detune > 0 ? [-p.detune / 2, p.detune / 2] : [0]
    const mix = new GainNode(this.ctx, { gain: 1 / detunes.length })
    const oscs = detunes.map((detune) => {
      const o = new OscillatorNode(this.ctx, { type: p.wave, frequency: freq, detune })
      // An event to start from: without one, a later glide's ramp would stretch back to time 0.
      o.frequency.setValueAtTime(freq, time)
      o.connect(mix)
      o.start(time)
      return o
    })

    // Filter envelope, in octaves above (or below) the cutoff.
    const cutoff = clampHz(p.cutoff)
    const at = (level: number) => clampHz(cutoff * 2 ** (p.envAmount * ENV_OCTAVES * level))
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: cutoff, Q: p.resonance })
    filter.frequency.setValueAtTime(cutoff, time)
    filter.frequency.exponentialRampToValueAtTime(at(1), time + p.fAttack)
    filter.frequency.setTargetAtTime(at(p.fSustain), time + p.fAttack, p.fDecay / 3)

    const amp = new GainNode(this.ctx, { gain: 0 })
    const peak = VOICE_LEVEL * velocity
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(peak, time + p.attack)
    amp.gain.setTargetAtTime(peak * p.sustain, time + p.attack, p.decay / 3)

    mix.connect(filter).connect(amp).connect(this.bus)
    oscs[0].addEventListener('ended', () => amp.disconnect())
    return { oscs, amp, filter, cutoff, pitch: { from: freq, to: freq, start: time, end: time } }
  }

  /** Fades a voice out from `time`, which may be in the future. */
  private releaseVoice(v: Voice, time: number, release = this.params.release) {
    // Holds whatever the envelopes will be at `time`, even if that's later.
    v.amp.gain.cancelAndHoldAtTime(time)
    v.amp.gain.setTargetAtTime(0, time, release / 3)
    v.filter.frequency.cancelAndHoldAtTime(time)
    v.filter.frequency.setTargetAtTime(v.cutoff, time, this.params.fRelease / 3)
    for (const o of v.oscs) o.stop(time + release * 2)
  }

  noteOff(note: number, time = this.ctx.currentTime) {
    if (this.params.mono) {
      if (this.sustainOn && this.held.includes(note)) this.sustained.add(note)
      else this.monoNoteOff(note, time)
      return
    }
    if (this.sustainOn && this.voices.has(note)) {
      this.sustained.add(note)
      return
    }
    this.release(note, time)
  }

  setSustain(on: boolean) {
    this.sustainOn = on
    if (on) return
    for (const note of this.sustained) {
      if (this.params.mono) this.monoNoteOff(note, this.ctx.currentTime)
      else this.release(note)
    }
    this.sustained.clear()
  }

  private release(note: number, time = this.ctx.currentTime) {
    const v = this.voices.get(note)
    if (!v) return
    this.voices.delete(note)
    this.releaseVoice(v, time)
  }

  allNotesOff() {
    this.sustainOn = false
    this.sustained.clear()
    for (const note of [...this.voices.keys()]) this.release(note)
    if (this.liveMono) this.releaseVoice(this.liveMono.voice, this.ctx.currentTime)
    this.liveMono = null
    this.held = []
  }
}
