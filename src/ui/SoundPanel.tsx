/**
 * The Sound window for one track. Synth tracks: preset, oscillator, filter,
 * filter envelope, amp envelope, drive, voice, LFO, and effect sends. Drum tracks: sends
 * only (each kit row's sound is chosen in the sequencer).
 */

import { useState } from 'react'
import type { Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import {
  applyPreset,
  switchEngine,
  type Engine,
  ENGINE_LABEL,
  ENGINES,
  matchesPreset,
  presetsFor,
  EQ_PARAMS,
  type Eq,
  LFO_TARGET_LABEL,
  LFO_TARGETS,
  lfoDepthSpec,
  type LfoTarget,
  SEND_PARAMS,
  type Sends,
  SYNTH_PARAMS,
  type SynthParamKey,
  type SynthParams,
  type Wave,
  WAVE_LABEL,
  WAVES,
} from '../state/sound'
import { InputControls } from './InputControls'
import { Knob } from './Knob'
import './sound.css'

type Section = { title: string; keys: SynthParamKey[] }
const SHARED: Section[] = [
  { title: 'FILTER', keys: ['cutoff', 'resonance', 'envAmount'] },
  { title: 'FILTER ENV', keys: ['fAttack', 'fDecay', 'fSustain', 'fRelease'] },
  { title: 'AMP ENV', keys: ['attack', 'decay', 'sustain', 'release'] },
  { title: 'DRIVE', keys: ['drive'] },
]
/** Each engine's own sections come first; the rest are shared. */
const SECTIONS: Record<Engine, Section[]> = {
  sub: [{ title: 'OSC', keys: ['octave', 'detune'] }, ...SHARED],
  fm: [
    { title: 'FM', keys: ['octave', 'ratio', 'fine', 'amount', 'vel'] },
    { title: 'AMOUNT ENV', keys: ['mAttack', 'mDecay', 'mSustain', 'mRelease'] },
    ...SHARED,
  ],
}

export function SoundPanel({ trackId }: { trackId: string }) {
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  if (!track) return <p className="hint">This track no longer exists.</p>
  const update = (fn: (t: Track) => Track) => projectStore.updateTrack(track.id, fn)
  const setSend = (key: keyof Sends, v: number) => update((t) => ({ ...t, sends: { ...t.sends, [key]: v } }))
  const setEq = (key: keyof Eq, v: number) => update((t) => ({ ...t, eq: { ...t.eq, [key]: v } }))
  const sends = (
    <>
      <section className="snd-section">
        <h3>EQ</h3>
        <div className="snd-knobs">
          {(Object.keys(EQ_PARAMS) as (keyof Eq)[]).map((key) => (
            <Knob key={key} spec={EQ_PARAMS[key]} value={track.eq[key]} auto={{ trackId: track.id, key: `eq.${key}` }} onChange={(v) => setEq(key, v)} />
          ))}
        </div>
      </section>
      <section className="snd-section">
        <h3>SENDS</h3>
        <div className="snd-knobs">
          {(Object.keys(SEND_PARAMS) as (keyof Sends)[]).map((key) => (
            <Knob key={key} spec={SEND_PARAMS[key]} value={track.sends[key]} auto={{ trackId: track.id, key: `send.${key}` }} onChange={(v) => setSend(key, v)} />
          ))}
        </div>
      </section>
    </>
  )

  return (
    <div className="snd" style={{ ['--snd-color' as string]: `var(--px-track-${track.color})` }}>
      {track.kind === 'drum' && <p className="hint">Each row's sound is set in the sequencer (click a row name).</p>}
      {track.kind === 'synth' && (
        <SynthToolbar
          params={track.synth}
          onChange={(synth) => update((t) => (t.kind === 'synth' ? { ...t, synth } : t))}
          onEngine={(e) => update((t) => (t.kind === 'synth' ? { ...t, ...switchEngine(t.synth, t.otherSound, e) } : t))}
        />
      )}
      {track.kind === 'input' ? (
        <InputControls track={track}>{sends}</InputControls>
      ) : (
        <div className="snd-sections">
          {track.kind === 'synth' && (
            <SynthSections trackId={track.id} params={track.synth} onChange={(synth) => update((t) => (t.kind === 'synth' ? { ...t, synth } : t))} />
          )}
          {sends}
        </div>
      )}
    </div>
  )
}

type SynthProps = { params: SynthParams; onChange: (p: SynthParams) => void }
/** A synth knob's automation key (Milestone 20). */
const synthAuto = (trackId: string, key: SynthParamKey) => ({ trackId, key: `synth.${key}` })

function SynthToolbar({ params, onChange, onEngine }: SynthProps & { onEngine: (e: Engine) => void }) {
  // The preset menu lists this engine's presets, and shows one only while the sound still matches it.
  const presets = presetsFor(params.engine)
  const matching = presets.find((p) => matchesPreset(params, p))
  const fm = params.engine === 'fm'
  const wave = fm ? params.fmWave : params.wave
  const [lastPreset, setLastPreset] = useState<string | null>(null)
  const presetLabel = matching?.name ?? (lastPreset ? `${lastPreset} (edited)` : 'Custom')

  return (
    <div className="snd-toolbar">
        <span className="seq-group" role="radiogroup" aria-label="Engine">
          {ENGINES.map((e) => (
            <button
              key={e}
              className="seq-btn"
              aria-pressed={params.engine === e}
              title={e === 'fm' ? 'FM: a modulator wobbles a sine (bells, electric piano, FM bass)' : 'Subtractive: oscillators through a filter'}
              onClick={() => {
                if (e === params.engine) return
                setLastPreset(null)
                onEngine(e)
              }}
            >
              {ENGINE_LABEL[e]}
            </button>
          ))}
        </span>
        <label className="snd-preset">
          PRESET
          <select
            className="px-select"
            value={matching?.name ?? ''}
            onChange={(e) => {
              const p = presets.find((x) => x.name === e.target.value)
              if (!p) return
              setLastPreset(p.name)
              onChange(applyPreset(params, p))
            }}
          >
            {!matching && <option value="">{presetLabel}</option>}
            {presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <span className="seq-group" role="radiogroup" aria-label={fm ? 'Modulator waveform' : 'Waveform'}>
          {fm && <span className="hint" title="The modulator's wave: sine is smooth, the others add grit">MOD</span>}
          {WAVES.map((w) => (
            <button key={w} className="seq-btn" aria-pressed={wave === w} onClick={() => onChange(fm ? { ...params, fmWave: w } : { ...params, wave: w })}>
              {WAVE_LABEL[w]}
            </button>
          ))}
        </span>
    </div>
  )
}

function SynthSections({ trackId, params, onChange }: SynthProps & { trackId: string }) {
  return (
    <>
      {SECTIONS[params.engine].map((s) => (
        <section key={s.title} className="snd-section">
          <h3>{s.title}</h3>
          <div className="snd-knobs">
            {s.keys.map((key) => (
              <Knob key={key} spec={SYNTH_PARAMS[key]} value={params[key]} auto={synthAuto(trackId, key)} onChange={(v) => onChange({ ...params, [key]: v })} />
            ))}
          </div>
        </section>
      ))}
      {/* One note at a time, with glide: slide steps in the sequencer, legato on the keyboard. */}
      <section className="snd-section">
        <h3>VOICE</h3>
        <div className="snd-knobs">
          <button
            className="seq-btn snd-mono"
            aria-pressed={params.mono}
            title={params.mono ? 'Mono: one note at a time, with glide' : 'Poly: chords allowed. Turn on MONO for glide and slide steps.'}
            onClick={() => onChange({ ...params, mono: !params.mono })}
          >
            {params.mono ? 'MONO' : 'POLY'}
          </button>
          <span className={params.mono ? undefined : 'snd-off'} title={params.mono ? undefined : 'Glide works in MONO'}>
            <Knob spec={SYNTH_PARAMS.glide} value={params.glide} auto={synthAuto(trackId, 'glide')} onChange={(glide) => onChange({ ...params, glide })} />
          </span>
        </div>
      </section>
      <LfoSection trackId={trackId} params={params} onChange={onChange} />
    </>
  )
}

const LFO_WAVES: Wave[] = ['sine', 'triangle', 'square', 'sawtooth']
const TARGET_TITLE: Record<LfoTarget, string> = {
  pitch: 'Pitch: vibrato (DEPTH in cents)',
  cutoff: 'Filter cutoff: wah and sweeps (DEPTH in octaves)',
  volume: 'Volume: tremolo and gating (DEPTH: how far it dips)',
  pan: 'Pan: autopan (DEPTH: how wide)',
  fm: 'FM amount: the tone gets brighter and darker',
}

/** LFO (Milestone 19): a slow wave that moves one part of the sound. DEPTH 0 is off. */
function LfoSection({ trackId, params, onChange }: SynthProps & { trackId: string }) {
  const set = (p: Partial<SynthParams>) => onChange({ ...params, ...p })
  const targets = LFO_TARGETS.filter((t) => t !== 'fm' || params.engine === 'fm')
  const rate = params.lfoSync ? 'lfoDiv' : 'lfoRate'
  return (
    <section className="snd-section">
      <h3 title="A slow wave that moves one part of the sound. Turn up DEPTH to hear it.">LFO</h3>
      <div className="snd-lfo">
        <div className="snd-knobs">
          <Knob spec={SYNTH_PARAMS[rate]} value={params[rate]} auto={synthAuto(trackId, rate)} onChange={(v) => set({ [rate]: v })} />
          <Knob spec={lfoDepthSpec(params.lfoTarget)} value={params.lfoDepth} auto={synthAuto(trackId, 'lfoDepth')} onChange={(lfoDepth) => set({ lfoDepth })} />
        </div>
        <div className="snd-lfo-grid">
          <span className="seq-group" role="radiogroup" aria-label="LFO target">
            {targets.map((t) => (
              <button key={t} className="seq-btn" aria-pressed={params.lfoTarget === t} title={TARGET_TITLE[t]} onClick={() => set({ lfoTarget: t })}>
                {LFO_TARGET_LABEL[t]}
              </button>
            ))}
          </span>
          <button
            className="seq-btn"
            aria-pressed={params.lfoSync}
            title={params.lfoSync ? 'SYNC: RATE is a note length at the tempo' : 'RATE in Hz. Turn on SYNC to follow the tempo.'}
            onClick={() => set({ lfoSync: !params.lfoSync })}
          >
            SYNC
          </button>
          <span className="seq-group" role="radiogroup" aria-label="LFO wave">
            {LFO_WAVES.map((w) => (
              <button key={w} className="seq-btn" aria-pressed={params.lfoWave === w} onClick={() => set({ lfoWave: w })}>
                {WAVE_LABEL[w]}
              </button>
            ))}
          </span>
          <button
            className="seq-btn"
            aria-pressed={params.lfoTrig}
            title={
              params.lfoTrig
                ? 'TRIG: each note starts its own LFO from the beginning'
                : 'One LFO for the whole track, moving all notes together. Turn on TRIG to restart it with each note.'
            }
            onClick={() => set({ lfoTrig: !params.lfoTrig })}
          >
            TRIG
          </button>
        </div>
      </div>
    </section>
  )
}
