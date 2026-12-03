/**
 * Sound settings: synth parameters per synth track, effect sends per track,
 * and the shared effects. One table describes every numeric parameter
 * (range, default, scale, display), so knobs, presets, validation and audio
 * all agree.
 */

export const WAVES = ['sawtooth', 'square', 'triangle', 'sine'] as const
export type Wave = (typeof WAVES)[number]
export const WAVE_LABEL: Record<Wave, string> = { sawtooth: 'SAW', square: 'SQR', triangle: 'TRI', sine: 'SIN' }

export type ParamSpec = {
  label: string
  min: number
  max: number
  default: number
  /** 'log' for frequencies and times, so the knob's middle is musically useful. */
  scale: 'linear' | 'log'
  step?: number // snap values (e.g. octaves, steps)
  format: (v: number) => string
}

const ms = (v: number) => (v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2)}s`)
const hz = (v: number) => (v < 1000 ? `${Math.round(v)}Hz` : `${(v / 1000).toFixed(1)}k`)
const pct = (v: number) => `${Math.round(v * 100)}%`

export const SYNTH_PARAMS = {
  octave: { label: 'OCT', min: -2, max: 2, default: 0, scale: 'linear', step: 1, format: (v) => (v > 0 ? `+${v}` : `${v}`) },
  detune: { label: 'DET', min: 0, max: 50, default: 8, scale: 'linear', format: (v) => `${Math.round(v)}c` },
  cutoff: { label: 'CUT', min: 40, max: 18000, default: 2400, scale: 'log', format: hz },
  resonance: { label: 'RES', min: 0, max: 20, default: 4, scale: 'linear', format: (v) => v.toFixed(1) },
  envAmount: { label: 'ENV', min: -1, max: 1, default: 0.3, scale: 'linear', format: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}` },
  fAttack: { label: 'A', min: 0.001, max: 2, default: 0.01, scale: 'log', format: ms },
  fDecay: { label: 'D', min: 0.01, max: 2, default: 0.3, scale: 'log', format: ms },
  fSustain: { label: 'S', min: 0, max: 1, default: 0.3, scale: 'linear', format: pct },
  fRelease: { label: 'R', min: 0.01, max: 4, default: 0.3, scale: 'log', format: ms },
  attack: { label: 'A', min: 0.001, max: 2, default: 0.005, scale: 'log', format: ms },
  decay: { label: 'D', min: 0.01, max: 2, default: 0.15, scale: 'log', format: ms },
  sustain: { label: 'S', min: 0, max: 1, default: 0.6, scale: 'linear', format: pct },
  release: { label: 'R', min: 0.01, max: 4, default: 0.25, scale: 'log', format: ms },
  drive: { label: 'DRV', min: 0, max: 1, default: 0, scale: 'linear', format: pct },
  glide: { label: 'GLIDE', min: 0.005, max: 1, default: 0.06, scale: 'log', format: ms },
  // FM engine (Milestone 12): the modulator's ratio to the carrier, how hard it modulates, and that amount's envelope.
  ratio: { label: 'RATIO', min: 0.5, max: 16, default: 1, scale: 'linear', step: 0.5, format: (v) => v.toFixed(1) },
  fine: { label: 'FINE', min: -0.5, max: 0.5, default: 0, scale: 'linear', format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}` },
  amount: { label: 'AMT', min: 0, max: 10, default: 2, scale: 'linear', format: (v) => v.toFixed(1) },
  vel: { label: 'VEL', min: 0, max: 1, default: 0.5, scale: 'linear', format: pct },
  mAttack: { label: 'A', min: 0.001, max: 2, default: 0.001, scale: 'log', format: ms },
  mDecay: { label: 'D', min: 0.01, max: 4, default: 0.5, scale: 'log', format: ms },
  mSustain: { label: 'S', min: 0, max: 1, default: 0.3, scale: 'linear', format: pct },
  mRelease: { label: 'R', min: 0.01, max: 4, default: 0.3, scale: 'log', format: ms },
} satisfies Record<string, ParamSpec>

export type SynthParamKey = keyof typeof SYNTH_PARAMS
export const ENGINES = ['sub', 'fm'] as const
export type Engine = (typeof ENGINES)[number]
export const ENGINE_LABEL: Record<Engine, string> = { sub: 'SUB', fm: 'FM' }

/**
 * A synth track's sound. `engine`: subtractive or FM (Milestone 12); `wave`
 * is the subtractive oscillator, `fmWave` the FM modulator. `mono`: one note
 * at a time on a single voice, with glide (Milestone 10).
 */
export type SynthParams = { engine: Engine; wave: Wave; fmWave: Wave; mono: boolean } & Record<SynthParamKey, number>

/** Settings only one engine uses; the rest (octave, filter, envelopes, voice, drive) are shared. */
export const ENGINE_ONLY: Record<Engine, readonly (keyof SynthParams)[]> = {
  sub: ['wave', 'detune'],
  fm: ['fmWave', 'ratio', 'fine', 'amount', 'vel', 'mAttack', 'mDecay', 'mSustain', 'mRelease'],
}

export const SEND_PARAMS = {
  delay: { label: 'DLY', min: 0, max: 1, default: 0, scale: 'linear', format: pct },
  reverb: { label: 'REV', min: 0, max: 1, default: 0, scale: 'linear', format: pct },
} satisfies Record<string, ParamSpec>
export type Sends = Record<keyof typeof SEND_PARAMS, number>

const db = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`
/** Per-track EQ (Milestone 16): low shelf, a movable mid band, high shelf. Flat by default. */
export const EQ_PARAMS = {
  low: { label: 'LOW', min: -12, max: 12, default: 0, scale: 'linear', format: db },
  mid: { label: 'MID', min: -12, max: 12, default: 0, scale: 'linear', format: db },
  midFreq: { label: 'FREQ', min: 200, max: 8000, default: 1000, scale: 'log', format: hz },
  high: { label: 'HIGH', min: -12, max: 12, default: 0, scale: 'linear', format: db },
} satisfies Record<string, ParamSpec>
export type Eq = Record<keyof typeof EQ_PARAMS, number>
/** Fixed corner frequencies of the shelves, and the mid band's width. */
export const EQ_LOW_HZ = 120
export const EQ_HIGH_HZ = 8000
export const EQ_MID_Q = 0.9

export const FX_PARAMS = {
  delaySteps: { label: 'TIME', min: 1, max: 16, default: 3, scale: 'linear', step: 1, format: (v) => `${v}/16` },
  delayFeedback: { label: 'FDBK', min: 0, max: 0.9, default: 0.35, scale: 'linear', format: pct },
  delayTone: { label: 'TONE', min: 500, max: 12000, default: 4000, scale: 'log', format: hz },
  reverbDecay: { label: 'SIZE', min: 0.3, max: 6, default: 2, scale: 'log', format: (v) => `${v.toFixed(1)}s` },
  reverbTone: { label: 'TONE', min: 1000, max: 16000, default: 8000, scale: 'log', format: hz },
} satisfies Record<string, ParamSpec>
export type FxSettings = Record<keyof typeof FX_PARAMS, number>

const defaults = <T extends Record<string, ParamSpec>>(specs: T) =>
  Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, s.default])) as Record<keyof T, number>

export const defaultSynth = (): SynthParams => ({ engine: 'sub', wave: 'sawtooth', fmWave: 'sine', mono: false, ...defaults(SYNTH_PARAMS) })
export const defaultSends = (): Sends => defaults(SEND_PARAMS)
export const defaultEq = (): Eq => defaults(EQ_PARAMS)
export const defaultFx = (): FxSettings => defaults(FX_PARAMS)

/** Clamps to the range and snaps to the step. */
export function clampParam(spec: ParamSpec, v: number): number {
  const c = Math.min(spec.max, Math.max(spec.min, v))
  return spec.step ? Math.round(c / spec.step) * spec.step : c
}

/** Knob position (0..1) for a value, respecting the parameter's scale. */
export function toKnob(spec: ParamSpec, v: number): number {
  const c = clampParam(spec, v)
  if (spec.scale === 'log') return Math.log(c / spec.min) / Math.log(spec.max / spec.min)
  return (c - spec.min) / (spec.max - spec.min)
}

/** Value for a knob position (0..1). */
export function fromKnob(spec: ParamSpec, k: number): number {
  const t = Math.min(1, Math.max(0, k))
  const v = spec.scale === 'log' ? spec.min * (spec.max / spec.min) ** t : spec.min + t * (spec.max - spec.min)
  return clampParam(spec, v)
}

/** Fills in and clamps a possibly partial or malformed set of values. */
export function sanitize<T extends Record<string, ParamSpec>>(specs: T, raw: unknown): Record<keyof T, number> {
  const r = (raw ?? {}) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(specs).map(([k, s]) => {
      const v = r[k]
      return [k, typeof v === 'number' && Number.isFinite(v) ? clampParam(s, v) : s.default]
    }),
  ) as Record<keyof T, number>
}

export function sanitizeSynth(raw: unknown): SynthParams {
  const r = raw as { engine?: unknown; wave?: unknown; fmWave?: unknown; mono?: unknown } | null
  const engine = ENGINES.find((e) => e === r?.engine) ?? 'sub'
  const wave = WAVES.find((w) => w === r?.wave) ?? 'sawtooth'
  const fmWave = WAVES.find((w) => w === r?.fmWave) ?? 'sine'
  return { engine, wave, fmWave, mono: r?.mono === true, ...sanitize(SYNTH_PARAMS, raw) }
}

export type Preset = { name: string; params: SynthParams }

const preset = (name: string, wave: Wave, p: Partial<Record<SynthParamKey, number>>, mono = false): Preset => ({
  name,
  params: { ...defaultSynth(), wave, mono, ...p },
})

/** FM presets: open filter (FM gets its brightness from AMOUNT), sine carrier. */
const fmPreset = (name: string, fmWave: Wave, p: Partial<Record<SynthParamKey, number>>, mono = false): Preset => ({
  name,
  params: { ...defaultSynth(), engine: 'fm', fmWave, mono, cutoff: 18000, resonance: 0, envAmount: 0, ...p },
})

export const PRESETS: Preset[] = [
  preset('Init', 'sawtooth', {}),
  preset('Saw Lead', 'sawtooth', { detune: 12, cutoff: 3200, resonance: 6, envAmount: 0.4, fDecay: 0.4, fSustain: 0.4, release: 0.2 }),
  preset('Fat Bass', 'sawtooth', { octave: -1, detune: 15, cutoff: 500, resonance: 8, envAmount: 0.6, fDecay: 0.18, fSustain: 0.1, decay: 0.3, sustain: 0.7, release: 0.08, drive: 0.25 }),
  preset('Soft Pad', 'triangle', { detune: 20, cutoff: 1400, resonance: 2, envAmount: 0.3, fAttack: 0.8, fDecay: 1.5, fSustain: 0.6, attack: 0.6, decay: 1, sustain: 0.8, release: 1.6 }),
  preset('Pluck', 'square', { detune: 5, cutoff: 900, resonance: 10, envAmount: 0.8, fDecay: 0.12, fSustain: 0, decay: 0.25, sustain: 0, release: 0.2 }),
  preset('Square Lead', 'square', { detune: 0, cutoff: 5000, resonance: 3, envAmount: 0.1, sustain: 0.7, release: 0.15 }),
  fmPreset('FM Init', 'sine', { sustain: 0.8 }),
  fmPreset('E.Piano', 'sine', { ratio: 1, amount: 2.4, vel: 0.8, mDecay: 1.2, mSustain: 0.12, mRelease: 0.5, attack: 0.002, decay: 1.8, sustain: 0.3, release: 0.5 }),
  fmPreset('Bell', 'sine', { ratio: 3.5, amount: 4, vel: 0.6, mDecay: 2.5, mSustain: 0.05, mRelease: 2, attack: 0.001, decay: 2, sustain: 0, release: 2 }),
  fmPreset('FM Bass', 'sine', { octave: -1, ratio: 1, amount: 5, vel: 0.5, mDecay: 0.25, mSustain: 0.2, mRelease: 0.1, attack: 0.001, decay: 0.4, sustain: 0.6, release: 0.08, drive: 0.2 }, true),
  fmPreset('FM Pluck', 'sine', { ratio: 2, amount: 3, vel: 0.7, mDecay: 0.15, mSustain: 0, mRelease: 0.1, attack: 0.001, decay: 0.35, sustain: 0, release: 0.25 }),
  fmPreset('Metal Hit', 'square', { ratio: 1.5, fine: 0.21, amount: 7, vel: 0.5, mDecay: 0.5, mSustain: 0, mRelease: 0.4, attack: 0.001, decay: 0.7, sustain: 0, release: 0.6 }),
  preset('Acid Bass', 'sawtooth', { octave: -1, detune: 0, cutoff: 380, resonance: 14, envAmount: 0.75, fDecay: 0.22, fSustain: 0.05, decay: 0.4, sustain: 0.8, release: 0.06, drive: 0.3, glide: 0.06 }, true),
]

/** Presets for an engine (the menu shows only these). */
export const presetsFor = (engine: Engine) => PRESETS.filter((p) => p.params.engine === engine)

/** Does the sound still match the preset? Only what that engine uses counts. */
export function matchesPreset(params: SynthParams, preset: Preset): boolean {
  if (params.engine !== preset.params.engine) return false
  const other = ENGINE_ONLY[preset.params.engine === 'sub' ? 'fm' : 'sub']
  return (Object.keys(preset.params) as (keyof SynthParams)[]).every((k) => other.includes(k) || preset.params[k] === params[k])
}

/** Loads a preset, keeping the other engine's own settings so switching back restores them. */
export function applyPreset(current: SynthParams, preset: Preset): SynthParams {
  const keep = ENGINE_ONLY[preset.params.engine === 'sub' ? 'fm' : 'sub']
  return { ...preset.params, ...Object.fromEntries(keep.map((k) => [k, current[k]])) }
}

/**
 * Switches a track's engine. The current sound is kept as the other sound, and
 * the engine's own last sound comes back (or its Init preset, the first time),
 * so switching back and forth restores each whole sound.
 */
export function switchEngine(synth: SynthParams, other: SynthParams | undefined, engine: Engine): { synth: SynthParams; otherSound: SynthParams } | null {
  if (synth.engine === engine) return null
  const next = other?.engine === engine ? other : presetsFor(engine)[0].params
  return { synth: next, otherSound: synth }
}
