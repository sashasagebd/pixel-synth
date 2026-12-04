/**
 * The LFO (Milestone 19): one per synth track, moving pitch, cutoff, volume,
 * pan or the FM amount. The maths is pure (tested in Node); the audio side
 * plays one cycle of the wave from a looped buffer, which (unlike an
 * oscillator) can start at any point of its cycle, so a free-running LFO can
 * line up with the bars.
 */

import { LFO_DIVS, lfoAmount, type LfoTarget, type SynthParams, type Wave } from '../state/sound.ts'

/** Samples in one cycle. The buffer is read with interpolation, so square and saw jumps are softened by 1/CYCLE of a cycle. */
export const CYCLE = 256
/** How far ahead a restarted LFO starts, so the phase it starts at is exact. */
const START_AHEAD_S = 0.01

/** The LFO's speed in Hz: a note value at the tempo when synced, else the RATE knob. */
export function lfoHz(p: Pick<SynthParams, 'lfoSync' | 'lfoDiv' | 'lfoRate'>, bpm: number): number {
  if (!p.lfoSync) return p.lfoRate
  const div = LFO_DIVS[Math.round(p.lfoDiv)] ?? LFO_DIVS[0]
  return bpm / 60 / div.beats
}

/** Where in its cycle (0..1) an LFO that started a cycle at `time0` is at `time`. */
export function lfoPhase(time: number, time0: number, hz: number): number {
  const x = (time - time0) * hz
  return x - Math.floor(x)
}

/**
 * The wave's value (-1..1) at a phase. Sine and triangle start at zero going
 * up; square starts high; saw falls from the top (a fresh accent at the
 * start of each cycle, which suits volume and cutoff).
 */
export function waveAt(wave: Wave, phase: number): number {
  switch (wave) {
    case 'sine':
      return Math.sin(2 * Math.PI * phase)
    case 'triangle':
      return phase < 0.25 ? 4 * phase : phase < 0.75 ? 2 - 4 * phase : 4 * phase - 4
    case 'square':
      return phase < 0.5 ? 1 : -1
    case 'sawtooth':
      return 1 - 2 * phase
  }
}

/**
 * One cycle as the LFO plays it into its target. Volume swings from full
 * (wave at the top) down to 1 - DEPTH (at the bottom), so it's shifted to
 * -1..0 and the voice's level stays at full when the LFO is off.
 */
export function lfoCycle(wave: Wave, target: LfoTarget): Float32Array<ArrayBuffer> {
  const out = new Float32Array(CYCLE)
  for (let i = 0; i < CYCLE; i++) {
    const w = waveAt(wave, i / CYCLE)
    out[i] = target === 'volume' ? (w - 1) / 2 : w
  }
  return out
}

/** What a sound's LFO does, or null when it does nothing (DEPTH 0, or FM on the subtractive engine). */
export type LfoSetup = { target: LfoTarget; wave: Wave; amount: number; trig: boolean }
export function lfoSetup(p: SynthParams): LfoSetup | null {
  if (p.lfoDepth <= 0 || (p.lfoTarget === 'fm' && p.engine !== 'fm')) return null
  return { target: p.lfoTarget, wave: p.lfoWave, amount: lfoAmount(p.lfoTarget, p.lfoDepth), trig: p.lfoTrig }
}

const buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>()

function cycleBuffer(ctx: BaseAudioContext, wave: Wave, target: LfoTarget): AudioBuffer {
  let cache = buffers.get(ctx)
  if (!cache) buffers.set(ctx, (cache = new Map()))
  const key = `${wave}:${target === 'volume' ? 'v' : ''}`
  let b = cache.get(key)
  if (!b) {
    b = new AudioBuffer({ length: CYCLE, sampleRate: ctx.sampleRate })
    b.copyToChannel(lfoCycle(wave, target), 0)
    cache.set(key, b)
  }
  return b
}

/** Starts an LFO wave at `time`, `phase` (0..1) into its cycle, looping at `hz`. */
export function startLfo(ctx: BaseAudioContext, wave: Wave, target: LfoTarget, hz: number, time: number, phase = 0): AudioBufferSourceNode {
  const buffer = cycleBuffer(ctx, wave, target)
  const src = new AudioBufferSourceNode(ctx, { buffer, loop: true, playbackRate: (hz * CYCLE) / ctx.sampleRate })
  src.start(time, phase * buffer.duration)
  return src
}

/** Where the bars are: the audio time of tick 0 and the tempo. Synced LFOs line up with it. */
export type Grid = { time0: number; bpm: number }

/**
 * A track's free-running LFO (TRIG off): one wave that every note of the
 * track connects to, so all notes move together. `out` carries the wave
 * already scaled to the target's unit. DEPTH changes reach sounding notes;
 * a new target or wave starts a new LFO (notes already playing keep the old
 * one's last state).
 */
export class TrackLfo {
  readonly out: GainNode
  readonly target: LfoTarget
  readonly wave: Wave
  private src: AudioBufferSourceNode | null = null
  /** Silent path to the speakers: Chrome stops running a source nothing audible pulls, which would let the LFO drift between notes. */
  private readonly keepAlive: GainNode
  private hz = 0
  private grid: Grid | null = null
  private readonly ctx: BaseAudioContext

  constructor(ctx: BaseAudioContext, setup: LfoSetup) {
    this.ctx = ctx
    this.target = setup.target
    this.wave = setup.wave
    this.out = new GainNode(ctx, { gain: setup.amount })
    this.keepAlive = new GainNode(ctx, { gain: 0 })
    this.out.connect(this.keepAlive).connect(ctx.destination)
  }

  setAmount(amount: number) {
    this.out.gain.setTargetAtTime(amount, this.ctx.currentTime, 0.01)
  }

  /**
   * Runs at `hz`. Synced, it restarts lined up with the bars whenever the
   * speed or the grid changes; free, it just changes speed and carries on.
   */
  update(hz: number, grid: Grid, synced: boolean) {
    if (this.src && hz === this.hz && (!synced || (grid.time0 === this.grid?.time0 && grid.bpm === this.grid.bpm))) return
    if (this.src && !synced) {
      this.src.playbackRate.setValueAtTime((hz * CYCLE) / this.ctx.sampleRate, this.ctx.currentTime)
    } else {
      const at = this.ctx.currentTime + START_AHEAD_S
      this.src?.stop(at)
      this.src = startLfo(this.ctx, this.wave, this.target, hz, at, lfoPhase(at, grid.time0, hz))
      this.src.connect(this.out)
    }
    this.hz = hz
    this.grid = grid
  }

  dispose() {
    this.src?.stop()
    this.src?.disconnect()
    this.src = null
    this.keepAlive.disconnect()
  }
}
