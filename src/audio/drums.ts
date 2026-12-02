/**
 * Built-in drum sounds, synthesized from oscillators and noise (no samples).
 * Each voice is fire-and-forget: it builds a few nodes, schedules them at
 * `time`, and they disconnect themselves when done.
 */

import type { DrumVoice } from '../state/project'

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>()

function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseBuffers.get(ctx)
  if (!buf) {
    buf = new AudioBuffer({ length: ctx.sampleRate, sampleRate: ctx.sampleRate })
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    noiseBuffers.set(ctx, buf)
  }
  return buf
}

type Env = { peak: number; decay: number; attack?: number }

/** A gain node shaped as a quick attack and exponential-ish decay. Returns it and its end time. */
function envelope(ctx: BaseAudioContext, out: AudioNode, time: number, { peak, decay, attack = 0.001 }: Env) {
  const g = new GainNode(ctx, { gain: 0 })
  g.gain.setValueAtTime(0, time)
  g.gain.linearRampToValueAtTime(peak, time + attack)
  g.gain.setTargetAtTime(0, time + attack, decay / 4)
  g.connect(out)
  return { node: g, end: time + attack + decay * 1.5 }
}

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, dest: AudioNode, time: number, end: number) {
  const o = new OscillatorNode(ctx, { type, frequency: freq })
  o.connect(dest)
  o.start(time)
  o.stop(end)
  o.onended = () => o.disconnect()
  return o
}

function noiseSource(ctx: BaseAudioContext, dest: AudioNode, time: number, end: number) {
  const n = new AudioBufferSourceNode(ctx, { buffer: noise(ctx), loop: true })
  n.connect(dest)
  n.start(time, Math.random() * 0.5)
  n.stop(end)
  n.onended = () => n.disconnect()
  return n
}

function filter(ctx: BaseAudioContext, type: BiquadFilterType, frequency: number, dest: AudioNode, Q = 1) {
  const f = new BiquadFilterNode(ctx, { type, frequency, Q })
  f.connect(dest)
  return f
}

/** Plays one hit of a built-in drum voice into `out` at `time`. */
/** Overall drum level, balanced against the synth (which peaks around 0.3 per voice). */
const DRUM_LEVEL = 0.4

export function playDrum(ctx: BaseAudioContext, out: AudioNode, voice: DrumVoice, time: number, velocity: number) {
  const v = Math.max(0.05, velocity) * DRUM_LEVEL
  switch (voice) {
    case 'kick': {
      const env = envelope(ctx, out, time, { peak: 1 * v, decay: 0.45 })
      const o = osc(ctx, 'sine', 150, env.node, time, env.end)
      o.frequency.setValueAtTime(150, time)
      o.frequency.exponentialRampToValueAtTime(45, time + 0.12)
      break
    }
    case 'snare': {
      const body = envelope(ctx, out, time, { peak: 0.5 * v, decay: 0.12 })
      osc(ctx, 'triangle', 185, body.node, time, body.end)
      const rattle = envelope(ctx, out, time, { peak: 0.7 * v, decay: 0.22 })
      noiseSource(ctx, filter(ctx, 'highpass', 1200, rattle.node), time, rattle.end)
      break
    }
    case 'clap': {
      // A few quick bursts, then a short tail: the "several hands" effect.
      const band = filter(ctx, 'bandpass', 1400, out, 1.2)
      for (const [offset, peak, decay] of [[0, 0.8, 0.02], [0.012, 0.7, 0.02], [0.024, 0.9, 0.18]]) {
        const env = envelope(ctx, band, time + offset, { peak: peak * v, decay })
        noiseSource(ctx, env.node, time + offset, env.end)
      }
      break
    }
    case 'hat-closed':
    case 'hat-open': {
      const env = envelope(ctx, out, time, { peak: 0.45 * v, decay: voice === 'hat-open' ? 0.4 : 0.06 })
      noiseSource(ctx, filter(ctx, 'highpass', 7000, env.node), time, env.end)
      break
    }
    case 'tom': {
      const env = envelope(ctx, out, time, { peak: 0.8 * v, decay: 0.35 })
      const o = osc(ctx, 'sine', 140, env.node, time, env.end)
      o.frequency.setValueAtTime(140, time)
      o.frequency.exponentialRampToValueAtTime(85, time + 0.25)
      break
    }
    case 'rim': {
      const env = envelope(ctx, out, time, { peak: 0.6 * v, decay: 0.03 })
      osc(ctx, 'square', 1700, filter(ctx, 'bandpass', 1700, env.node, 3), time, env.end)
      break
    }
    case 'cowbell': {
      const env = envelope(ctx, out, time, { peak: 0.35 * v, decay: 0.3 })
      const band = filter(ctx, 'bandpass', 800, env.node, 2)
      osc(ctx, 'square', 540, band, time, env.end)
      osc(ctx, 'square', 800, band, time, env.end)
      break
    }
  }
}
