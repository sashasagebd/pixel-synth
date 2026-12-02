import { defaultSynth, type SynthParams } from '../state/sound'

/** What any synth engine offers, so a second engine (FM, wavetable) can slot in. */
export interface SynthEngine {
  noteOn(note: number, velocity?: number, time?: number): void
  noteOff(note: number, time?: number): void
  /** Plays a note of known length at an exact time (sequencer). Independent of live notes. */
  trigger(note: number, velocity: number, time: number, duration: number): void
  /** Silences sequenced notes, including ones booked for the near future. */
  stopTriggered(): void
  /** While on, note-offs are deferred until the pedal is released. */
  setSustain(on: boolean): void
  allNotesOff(): void
}

type Voice = { oscs: OscillatorNode[]; amp: GainNode; filter: BiquadFilterNode; cutoff: number }

const MAX_VOICES = 8
const VOICE_LEVEL = 0.3 // per voice at full velocity; leaves headroom for chords
const ENV_OCTAVES = 4 // filter envelope amount 1.0 = sweep 4 octaves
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
 * Polyphonic subtractive synth: two slightly detuned oscillators -> lowpass
 * filter with its own envelope -> amp envelope; all voices -> drive -> out.
 * Settings apply to notes started after a change.
 */
export class SubtractiveSynth implements SynthEngine {
  private params: SynthParams
  private voices = new Map<number, Voice>()
  private sustainOn = false
  private sustained = new Set<number>()
  private triggered = new Set<Voice>()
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
    this.params = p
    if (driveChanged) {
      this.shaper.curve = driveCurve(p.drive)
      // Drive makes things louder; bring the level back down a little.
      this.makeup.gain.value = 1 / (1 + p.drive * 1.5)
    }
  }

  noteOn(note: number, velocity = 0.8, time = this.ctx.currentTime) {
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

  trigger(note: number, velocity: number, time: number, duration: number) {
    const v = this.createVoice(note, velocity, time)
    this.triggered.add(v)
    this.releaseVoice(v, time + duration)
    v.oscs[0].addEventListener('ended', () => this.triggered.delete(v))
  }

  stopTriggered() {
    const now = this.ctx.currentTime
    for (const v of this.triggered) this.releaseVoice(v, now, 0.01)
    this.triggered.clear()
  }

  private createVoice(note: number, velocity: number, time: number): Voice {
    const p = this.params
    const freq = midiToHz(note) * 2 ** p.octave
    // Two oscillators detuned apart for width; one when detune is zero.
    const detunes = p.detune > 0 ? [-p.detune / 2, p.detune / 2] : [0]
    const mix = new GainNode(this.ctx, { gain: 1 / detunes.length })
    const oscs = detunes.map((detune) => {
      const o = new OscillatorNode(this.ctx, { type: p.wave, frequency: freq, detune })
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
    return { oscs, amp, filter, cutoff }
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
    if (this.sustainOn && this.voices.has(note)) {
      this.sustained.add(note)
      return
    }
    this.release(note, time)
  }

  setSustain(on: boolean) {
    this.sustainOn = on
    if (on) return
    for (const note of this.sustained) this.release(note)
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
  }
}
