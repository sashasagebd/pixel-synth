/**
 * Minimal polyphonic subtractive synth: oscillator -> lowpass -> amp envelope.
 * Kept behind a small interface so a second engine (FM, wavetable) can slot in.
 */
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

export type SubtractiveParams = {
  wave: OscillatorType
  cutoff: number // Hz
  resonance: number // Q
  attack: number // s
  decay: number // s
  sustain: number // 0..1
  release: number // s
}

export const defaultSubtractiveParams: SubtractiveParams = {
  wave: 'sawtooth',
  cutoff: 2400,
  resonance: 4,
  attack: 0.005,
  decay: 0.15,
  sustain: 0.6,
  release: 0.25,
}

type Voice = { osc: OscillatorNode; amp: GainNode; filter: BiquadFilterNode }

const MAX_VOICES = 8

export function midiToHz(note: number): number {
  return 440 * 2 ** ((note - 69) / 12)
}

export class SubtractiveSynth implements SynthEngine {
  params: SubtractiveParams = { ...defaultSubtractiveParams }
  private voices = new Map<number, Voice>()
  private sustainOn = false
  private sustained = new Set<number>()
  private triggered = new Set<Voice>()
  private readonly ctx: BaseAudioContext
  private readonly out: AudioNode

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx
    this.out = out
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
    v.osc.addEventListener('ended', () => this.triggered.delete(v))
  }

  stopTriggered() {
    const now = this.ctx.currentTime
    for (const v of this.triggered) this.releaseVoice(v, now, 0.01)
    this.triggered.clear()
  }

  private createVoice(note: number, velocity: number, time: number): Voice {
    const p = this.params
    const osc = new OscillatorNode(this.ctx, { type: p.wave, frequency: midiToHz(note) })
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: p.cutoff, Q: p.resonance })
    const amp = new GainNode(this.ctx, { gain: 0 })

    const peak = 0.3 * velocity
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(peak, time + p.attack)
    amp.gain.setTargetAtTime(peak * p.sustain, time + p.attack, p.decay / 3)

    osc.connect(filter).connect(amp).connect(this.out)
    osc.start(time)
    osc.addEventListener('ended', () => amp.disconnect())
    return { osc, amp, filter }
  }

  /** Fades a voice out from `time`, which may be in the future. */
  private releaseVoice(v: Voice, time: number, release = this.params.release) {
    // Holds whatever the envelope will be at `time`, even if that's later.
    v.amp.gain.cancelAndHoldAtTime(time)
    v.amp.gain.setTargetAtTime(0, time, release / 3)
    v.osc.stop(time + release * 2)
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
