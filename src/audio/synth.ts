/**
 * Minimal polyphonic subtractive synth: oscillator -> lowpass -> amp envelope.
 * Kept behind a small interface so a second engine (FM, wavetable) can slot in.
 */
export interface SynthEngine {
  noteOn(note: number, velocity?: number, time?: number): void
  noteOff(note: number, time?: number): void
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
  private readonly ctx: BaseAudioContext
  private readonly out: AudioNode

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx
    this.out = out
  }

  noteOn(note: number, velocity = 0.8, time = this.ctx.currentTime) {
    this.noteOff(note, time)
    if (this.voices.size >= MAX_VOICES) {
      // Steal the oldest voice (Map preserves insertion order).
      const oldest = this.voices.keys().next().value
      if (oldest !== undefined) this.noteOff(oldest, time)
    }

    const p = this.params
    const osc = new OscillatorNode(this.ctx, {
      type: p.wave,
      frequency: midiToHz(note),
    })
    const filter = new BiquadFilterNode(this.ctx, {
      type: 'lowpass',
      frequency: p.cutoff,
      Q: p.resonance,
    })
    const amp = new GainNode(this.ctx, { gain: 0 })

    const peak = 0.3 * velocity
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(peak, time + p.attack)
    amp.gain.setTargetAtTime(peak * p.sustain, time + p.attack, p.decay / 3)

    osc.connect(filter).connect(amp).connect(this.out)
    osc.start(time)
    this.voices.set(note, { osc, amp, filter })
  }

  noteOff(note: number, time = this.ctx.currentTime) {
    const v = this.voices.get(note)
    if (!v) return
    this.voices.delete(note)
    const { release } = this.params
    v.amp.gain.cancelScheduledValues(time)
    v.amp.gain.setValueAtTime(v.amp.gain.value, time)
    v.amp.gain.setTargetAtTime(0, time, release / 3)
    v.osc.stop(time + release * 2)
    v.osc.onended = () => v.amp.disconnect()
  }

  allNotesOff() {
    for (const note of [...this.voices.keys()]) this.noteOff(note)
  }
}
