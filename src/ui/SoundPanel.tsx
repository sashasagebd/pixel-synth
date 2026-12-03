/**
 * The Sound window for one track. Synth tracks: preset, oscillator, filter,
 * filter envelope, amp envelope, drive, and effect sends. Drum tracks: sends
 * only (each kit row's sound is chosen in the sequencer).
 */

import { useState } from 'react'
import type { Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { PRESETS, SEND_PARAMS, type Sends, SYNTH_PARAMS, type SynthParamKey, type SynthParams, WAVE_LABEL, WAVES } from '../state/sound'
import { InputControls } from './InputControls'
import { Knob } from './Knob'
import './sound.css'

const SECTIONS: { title: string; keys: SynthParamKey[] }[] = [
  { title: 'OSC', keys: ['octave', 'detune'] },
  { title: 'FILTER', keys: ['cutoff', 'resonance', 'envAmount'] },
  { title: 'FILTER ENV', keys: ['fAttack', 'fDecay', 'fSustain', 'fRelease'] },
  { title: 'AMP ENV', keys: ['attack', 'decay', 'sustain', 'release'] },
  { title: 'DRIVE', keys: ['drive'] },
]

export function SoundPanel({ trackId }: { trackId: string }) {
  const track = useProject((p) => p.tracks.find((t) => t.id === trackId))
  if (!track) return <p className="hint">This track no longer exists.</p>
  const update = (fn: (t: Track) => Track) => projectStore.updateTrack(track.id, fn)
  const setSend = (key: keyof Sends, v: number) => update((t) => ({ ...t, sends: { ...t.sends, [key]: v } }))
  const sends = (
    <section className="snd-section">
      <h3>SENDS</h3>
      <div className="snd-knobs">
        {(Object.keys(SEND_PARAMS) as (keyof Sends)[]).map((key) => (
          <Knob key={key} spec={SEND_PARAMS[key]} value={track.sends[key]} onChange={(v) => setSend(key, v)} />
        ))}
      </div>
    </section>
  )

  return (
    <div className="snd" style={{ ['--snd-color' as string]: `var(--px-track-${track.color})` }}>
      {track.kind === 'drum' && <p className="hint">Each row's sound is set in the sequencer (click a row name).</p>}
      {track.kind === 'synth' && (
        <SynthToolbar params={track.synth} onChange={(synth) => update((t) => (t.kind === 'synth' ? { ...t, synth } : t))} />
      )}
      {track.kind === 'input' ? (
        <InputControls track={track}>{sends}</InputControls>
      ) : (
        <div className="snd-sections">
          {track.kind === 'synth' && (
            <SynthSections params={track.synth} onChange={(synth) => update((t) => (t.kind === 'synth' ? { ...t, synth } : t))} />
          )}
          {sends}
        </div>
      )}
    </div>
  )
}

type SynthProps = { params: SynthParams; onChange: (p: SynthParams) => void }

function SynthToolbar({ params, onChange }: SynthProps) {
  // The preset menu shows a preset only while the sound still matches it.
  const matching = PRESETS.find((p) => (Object.keys(p.params) as (keyof SynthParams)[]).every((k) => p.params[k] === params[k]))
  const [lastPreset, setLastPreset] = useState<string | null>(null)
  const presetLabel = matching?.name ?? (lastPreset ? `${lastPreset} (edited)` : 'Custom')

  return (
    <div className="snd-toolbar">
        <label className="snd-preset">
          PRESET
          <select
            className="px-select"
            value={matching?.name ?? ''}
            onChange={(e) => {
              const p = PRESETS.find((x) => x.name === e.target.value)
              if (!p) return
              setLastPreset(p.name)
              onChange(p.params)
            }}
          >
            {!matching && <option value="">{presetLabel}</option>}
            {PRESETS.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <span className="seq-group" role="radiogroup" aria-label="Waveform">
          {WAVES.map((w) => (
            <button key={w} className="seq-btn" aria-pressed={params.wave === w} onClick={() => onChange({ ...params, wave: w })}>
              {WAVE_LABEL[w]}
            </button>
          ))}
        </span>
    </div>
  )
}

function SynthSections({ params, onChange }: SynthProps) {
  return (
    <>
      {SECTIONS.map((s) => (
        <section key={s.title} className="snd-section">
          <h3>{s.title}</h3>
          <div className="snd-knobs">
            {s.keys.map((key) => (
              <Knob key={key} spec={SYNTH_PARAMS[key]} value={params[key]} onChange={(v) => onChange({ ...params, [key]: v })} />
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
            <Knob spec={SYNTH_PARAMS.glide} value={params.glide} onChange={(glide) => onChange({ ...params, glide })} />
          </span>
        </div>
      </section>
    </>
  )
}
