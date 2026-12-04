import { defaultSynth, type SynthParams } from '../state/sound'
import { VELOCITY } from '../state/pattern'
import { type Glide, glideAt } from './mono'
import { type EnvelopeShape, envelopeAt, holdAt } from './hold'
import { type Grid, lfoHz, lfoSetup, startLfo, TrackLfo } from './lfo'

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

/**
 * What makes a voice's tone, before the shared filter and amp. `pitched`:
 * params that follow the note's pitch (times `factor`), so glides move them
 * together. `envs`: extra envelopes released with the note (FM's AMOUNT).
 */
type Tone = {
  out: AudioNode
  /** What plays (oscillators, or the sampler's buffer source); the first one's end frees the voice. */
  oscs: (OscillatorNode | AudioBufferSourceNode)[]
  pitched: { param: AudioParam; factor: number }[]
  envs: (Shape & { release: number })[]
  /** FM: the modulation amount, which the LFO can move. */
  fmIndex?: AudioParam
  /** FM, while an AMOUNT lane plays: the amount itself (the envelope is then 0..1). */
  amt?: AudioParam
}

/** Settings a lane moves for the whole track at once (Milestone 20). */
export type TrackAutoKey = 'drive' | 'lfoDepth' | 'lfoRate' | 'lfoDiv'
/** Settings a lane moves in sounding voices, through an offset each voice listens to. */
export type OffsetKey = 'cutoff' | 'resonance' | 'amount'

/**
 * An envelope's attack and decay, so they can be picked up again after a
 * release is undone, and (Firefox) so its value at any moment is known.
 */
type Shape = EnvelopeShape & { param: AudioParam }

/** Continues an envelope from `t` as if it had never been released: finish the attack, then decay to sustain. */
function resume(s: Shape, t: number) {
  if (t < s.attackEnd) {
    if (s.exp) s.param.exponentialRampToValueAtTime(s.peak, s.attackEnd)
    else s.param.linearRampToValueAtTime(s.peak, s.attackEnd)
    s.param.setTargetAtTime(s.sustain, s.attackEnd, s.decay / 3)
  } else {
    s.param.setTargetAtTime(s.sustain, t, s.decay / 3) // decay is memoryless: same curve from here
  }
}

/**
 * `pitch`: the latest glide (or steady pitch), to know the frequency at any moment.
 * `releaseAt`: when its release is booked (Infinity if none), so a glide can undo just that.
 */
type Voice = Tone & {
  amp: GainNode
  filter: BiquadFilterNode
  cutoff: number
  pitch: Glide
  releaseAt: number
  shapes: Shape[]
  /** TRIG: the note's own LFO, stopped with the note. */
  lfoSrc?: AudioBufferSourceNode
}

/** The one sounding voice of a mono part (sequencer or live), and until when it's booked to sound. */
type MonoVoice = { voice: Voice; end: number }

const MAX_VOICES = 8
const VOICE_LEVEL = 0.3 // per voice at full velocity; leaves headroom for chords
/** The sampler plays a sample louder than an oscillator: at full velocity, 0.6 of its own level. */
const SAMPLE_GAIN = 2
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
 * The synth: a tone (subtractive: two slightly detuned oscillators; or FM:
 * a modulator and a carrier) -> lowpass filter with its own envelope -> amp
 * envelope; all voices -> drive -> out. Settings apply to notes started
 * after a change.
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
  /** Where the bars are, for a synced LFO. */
  private grid: Grid = { time0: 0, bpm: 120 }
  /** The track's free-running LFO (TRIG off), while one is in use. */
  private trackLfo: TrackLfo | null = null
  /** Automation (Milestone 20): DRIVE and LFO values a lane holds, over the knobs' own. */
  private auto: Partial<Record<TrackAutoKey, number>> = {}
  /** Offsets that new voices listen to (CUTOFF in cents, RES, FM AMOUNT), made when a lane first needs one. */
  private readonly offsets: Partial<Record<OffsetKey, ConstantSourceNode>> = {}
  private drive = NaN

  /** The sampler engine's decoded samples (Milestone 23), by library id; undefined while loading or missing. */
  private readonly samples: (id: string) => AudioBuffer | undefined

  constructor(ctx: BaseAudioContext, out: AudioNode, params: SynthParams = defaultSynth(), samples: (id: string) => AudioBuffer | undefined = () => undefined) {
    this.ctx = ctx
    this.params = params
    this.samples = samples
    this.bus = new GainNode(ctx)
    this.shaper = new WaveShaperNode(ctx, { oversample: '2x' })
    this.makeup = new GainNode(ctx)
    this.bus.connect(this.shaper).connect(this.makeup).connect(out)
    this.setParams(params)
  }

  setParams(p: SynthParams) {
    if (p.mono !== this.params.mono) this.allNotesOff() // switching modes: start clean
    this.params = p
    this.applyDrive()
    this.syncLfo()
  }

  /** The knobs, with what automation lanes hold for the whole track. */
  private eff(): SynthParams {
    return Object.keys(this.auto).length ? { ...this.params, ...this.auto } : this.params
  }

  /**
   * What the LFO does now. While a DEPTH lane plays, the LFO stays connected
   * even at depth 0, so a lane rising from 0 reaches notes already sounding.
   */
  private lfoNow() {
    const p = this.eff()
    const keep = this.auto.lfoDepth !== undefined && p.lfoDepth <= 0
    return { p, setup: lfoSetup(keep ? { ...p, lfoDepth: 1e-9 } : p) }
  }

  private applyDrive() {
    const drive = this.eff().drive
    if (drive === this.drive) return
    this.drive = drive
    this.shaper.curve = driveCurve(drive)
    // Drive makes things louder; bring the level back down a little.
    this.makeup.gain.value = 1 / (1 + drive * 1.5)
  }

  /** Automation: a lane's value for DRIVE or the LFO (undefined: back to the knob). */
  setAuto(key: TrackAutoKey, value: number | undefined) {
    if (value === undefined) delete this.auto[key]
    else this.auto[key] = value
    this.applyDrive()
    this.syncLfo()
  }

  get context(): BaseAudioContext {
    return this.ctx
  }

  /** Automation: the offset sounding voices listen to for CUTOFF (cents), RES or FM AMOUNT. */
  offset(key: OffsetKey): AudioParam {
    let node = this.offsets[key]
    if (!node) {
      node = this.offsets[key] = new ConstantSourceNode(this.ctx, { offset: 0 })
      node.start()
    }
    return node.offset
  }

  /** Tells the synth where the bars are (playback started, or the tempo changed). */
  setGrid(grid: Grid) {
    if (grid.time0 === this.grid.time0 && grid.bpm === this.grid.bpm) return
    this.grid = grid
    this.syncLfo()
  }

  /** Keeps the free-running LFO in step with the settings: there only when it's used and not per note. */
  private syncLfo() {
    const { p, setup } = this.lfoNow()
    let lfo = this.trackLfo
    if (lfo && (!setup || setup.trig || setup.target !== lfo.target || setup.wave !== lfo.wave)) {
      lfo.dispose()
      lfo = this.trackLfo = null
    }
    if (!setup || setup.trig) return
    lfo ??= this.trackLfo = new TrackLfo(this.ctx, setup)
    lfo.setAmount(setup.amount)
    lfo.update(lfoHz(p, this.grid.bpm), this.grid, p.lfoSync)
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

  /** `sound`: this note's settings when they differ from the knobs (automation lanes read at the note's start). */
  trigger(note: number, velocity: number, time: number, duration: number, glide = false, sound?: SynthParams) {
    if (!sound || sound === this.params) return this.play(note, velocity, time, duration, glide)
    const knobs = this.params
    this.params = sound
    try {
      this.play(note, velocity, time, duration, glide)
    } finally {
      this.params = knobs
    }
  }

  private play(note: number, velocity: number, time: number, duration: number, glide: boolean) {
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
    // Undo the release booked for the note being glided from (the sequencer books it
    // at the moment it hands over), and carry on its attack and decay as if it hadn't
    // been released. An envelope that wasn't released is left running as it is.
    if (v.releaseAt !== Infinity) {
      for (const s of v.shapes) {
        holdAt(s.param, v.releaseAt, envelopeAt(s, v.releaseAt))
        resume(s, v.releaseAt)
      }
      v.releaseAt = Infinity
    }
    // Start from the exact pitch at `time` (mid-glide if the last one hasn't finished).
    const from = glideAt(v.pitch, time)
    v.pitch = { from, to: target, start: time, end: time + this.params.glide }
    for (const { param, factor } of v.pitched) {
      param.cancelScheduledValues(time)
      param.setValueAtTime(from * factor, time)
      param.exponentialRampToValueAtTime(target * factor, v.pitch.end)
    }
    v.lfoSrc?.stop(time + 3600)
    for (const o of v.oscs) o.stop(time + 3600) // replaces the stop booked with the release; the next release books a new one
  }

  /** Subtractive tone: two oscillators detuned apart for width; one when detune is zero. */
  private subTone(freq: number, time: number): Tone {
    const p = this.params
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
    return { out: mix, oscs, pitched: oscs.map((o) => ({ param: o.frequency, factor: 1 })), envs: [] }
  }

  /**
   * FM tone (Milestone 12): a modulator at RATIO (+FINE) times the note wobbles
   * a sine carrier's frequency. The wobble depth is the AMOUNT envelope (the
   * modulation index) times the modulator's frequency, so brightness is the same
   * across the keyboard. VEL lets playing harder raise AMOUNT.
   */
  private fmTone(freq: number, velocity: number, time: number): Tone {
    const p = this.params
    const ratio = Math.max(0.01, p.ratio + p.fine)
    const carrier = new OscillatorNode(this.ctx, { type: 'sine', frequency: freq })
    carrier.frequency.setValueAtTime(freq, time)
    const mod = new OscillatorNode(this.ctx, { type: p.fmWave, frequency: freq * ratio })
    mod.frequency.setValueAtTime(freq * ratio, time)

    // While an AMOUNT lane plays, the envelope runs 0..1 and a gain after it is the amount, which the lane moves.
    const automated = this.offsets.amount !== undefined
    const index = new GainNode(this.ctx, { gain: 0 })
    const velScale = Math.max(0, 1 + p.vel * (velocity / VELOCITY.normal - 1))
    const peak = automated ? velScale : p.amount * velScale
    index.gain.setValueAtTime(0, time)
    index.gain.linearRampToValueAtTime(peak, time + p.mAttack)
    index.gain.setTargetAtTime(peak * p.mSustain, time + p.mAttack, p.mDecay / 3)
    const depth = new GainNode(this.ctx, { gain: freq * ratio })
    depth.gain.setValueAtTime(freq * ratio, time)

    const amt = automated ? new GainNode(this.ctx, { gain: p.amount }) : null
    mod.connect(index)
    ;(amt ? index.connect(amt) : index).connect(depth).connect(carrier.frequency)
    mod.start(time)
    carrier.start(time)
    return {
      out: carrier,
      oscs: [carrier, mod],
      pitched: [
        { param: carrier.frequency, factor: 1 },
        { param: mod.frequency, factor: ratio },
        { param: depth.gain, factor: ratio },
      ],
      envs: [{ param: index.gain, release: p.mRelease, start: time, from: 0, attackEnd: time + p.mAttack, peak, sustain: peak * p.mSustain, decay: p.mDecay }],
      fmIndex: amt ? amt.gain : index.gain,
      amt: amt?.gain,
    }
  }

  /**
   * Sampler tone (Milestone 23): the sample played faster or slower so that
   * ROOT sounds at its own pitch (higher notes are shorter), from START, with
   * an optional sustain loop between the loop markers. A missing or still
   * loading sample plays silence.
   */
  private smpTone(freq: number, time: number): Tone {
    const p = this.params
    const buffer = this.samples(p.sampleId)
    const out = new GainNode(this.ctx, { gain: SAMPLE_GAIN })
    if (!buffer) {
      const silent = new AudioBufferSourceNode(this.ctx) // no buffer: silence, but a voice like any other
      silent.connect(out)
      silent.start(time)
      return { out, oscs: [silent], pitched: [], envs: [] }
    }
    const per = 2 ** (p.smpFine / 1200) / midiToHz(p.root) // playback rate per Hz
    const dur = buffer.duration
    const [a, b] = p.loopStart < p.loopEnd ? [p.loopStart, p.loopEnd] : [p.loopEnd, p.loopStart]
    const src = new AudioBufferSourceNode(this.ctx, {
      buffer,
      playbackRate: freq * per,
      loop: p.smpLoop,
      loopStart: a * dur,
      loopEnd: Math.max(a * dur + 0.005, b * dur),
    })
    src.playbackRate.setValueAtTime(freq * per, time) // an event to glide from
    src.connect(out)
    src.start(time, Math.min(p.smpStart, 0.99) * dur)
    return { out, oscs: [src], pitched: [{ param: src.playbackRate, factor: per }], envs: [] }
  }

  private createVoice(note: number, velocity: number, time: number): Voice {
    const p = this.params
    const freq = midiToHz(note) * 2 ** p.octave
    const tone = p.engine === 'fm' ? this.fmTone(freq, velocity, time) : p.engine === 'smp' ? this.smpTone(freq, time) : this.subTone(freq, time)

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

    tone.out.connect(filter).connect(amp)
    const lfo = this.voiceLfo(tone, filter, amp, time)
    lfo.last.connect(this.bus)
    // Automation offsets this voice follows while it sounds.
    const hooks: [AudioNode, AudioParam][] = []
    const listen = (key: OffsetKey, param: AudioParam | undefined) => {
      const node = this.offsets[key]
      if (!node || !param) return
      node.connect(param)
      hooks.push([node, param])
    }
    listen('cutoff', filter.detune)
    listen('resonance', filter.Q)
    listen('amount', tone.amt)
    tone.oscs[0].addEventListener('ended', () => {
      amp.disconnect()
      lfo.done()
      for (const [node, param] of hooks) node.disconnect(param)
    })
    const shapes: Shape[] = [
      { param: amp.gain, start: time, from: 0, attackEnd: time + p.attack, peak, sustain: peak * p.sustain, decay: p.decay },
      { param: filter.frequency, start: time, from: cutoff, attackEnd: time + p.fAttack, peak: at(1), sustain: at(p.fSustain), decay: p.fDecay, exp: true },
      ...tone.envs,
    ]
    return { ...tone, amp, filter, cutoff, pitch: { from: freq, to: freq, start: time, end: time }, releaseAt: Infinity, shapes, lfoSrc: lfo.src }
  }

  /**
   * Connects the LFO to a new voice: the track's running one, or (TRIG) the
   * note's own, started with the note. Volume and pan get a node of their own
   * after the amp. `last`: the voice's output; `done`: unhooks the voice
   * once it has ended, so the track's LFO doesn't keep it alive.
   */
  private voiceLfo(tone: Tone, filter: BiquadFilterNode, amp: GainNode, time: number) {
    const none = { last: amp as AudioNode, src: undefined, done: () => {} }
    const { p, setup } = this.lfoNow()
    if (!setup) return none
    let out: AudioNode
    let src: AudioBufferSourceNode | undefined
    if (setup.trig) {
      src = startLfo(this.ctx, setup.wave, setup.target, lfoHz(p, this.grid.bpm), time)
      out = src.connect(new GainNode(this.ctx, { gain: setup.amount }))
    } else {
      if (!this.trackLfo) return none
      out = this.trackLfo.out
    }
    let last: AudioNode = amp
    const params: AudioParam[] = []
    switch (setup.target) {
      case 'pitch':
        params.push(...tone.oscs.map((o) => o.detune))
        break
      case 'cutoff':
        params.push(filter.detune)
        break
      case 'fm':
        if (tone.fmIndex) params.push(tone.fmIndex)
        break
      case 'volume': {
        const g = new GainNode(this.ctx)
        last = amp.connect(g)
        params.push(g.gain)
        break
      }
      case 'pan': {
        // The browser's panner puts a mono voice 3 dB down at the centre; lift it back so PAN at
        // the centre is as loud as no LFO (as the mixer's pan does).
        const pan = new StereoPannerNode(this.ctx)
        last = amp.connect(new GainNode(this.ctx, { gain: Math.SQRT2 })).connect(pan)
        params.push(pan.pan)
        break
      }
    }
    for (const param of params) out.connect(param)
    const done = () => {
      if (last !== amp) last.disconnect()
      if (src) return out.disconnect()
      for (const param of params) {
        try {
          out.disconnect(param)
        } catch {
          // already gone
        }
      }
    }
    return { last, src, done }
  }

  /** Fades a voice out from `time`, which may be in the future. */
  private releaseVoice(v: Voice, time: number, release = this.params.release) {
    v.releaseAt = time
    // Holds whatever the envelopes will be at `time`, even if that's later.
    const [amp, filter] = v.shapes
    holdAt(amp.param, time, envelopeAt(amp, time))
    amp.param.setTargetAtTime(0, time, release / 3)
    holdAt(filter.param, time, envelopeAt(filter, time))
    filter.param.setTargetAtTime(v.cutoff, time, this.params.fRelease / 3)
    for (const e of v.envs) {
      holdAt(e.param, time, envelopeAt(e, time))
      e.param.setTargetAtTime(0, time, e.release / 3)
    }
    for (const o of v.oscs) o.stop(time + release * 2)
    v.lfoSrc?.stop(time + release * 2)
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

  /** The track is gone: stop its LFO (notes are stopped separately). */
  dispose() {
    this.trackLfo?.dispose()
    this.trackLfo = null
    for (const node of Object.values(this.offsets)) node.stop()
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
