/** The Effects window: settings of the shared delay and reverb. Tracks feed them via their sends. */

import { projectStore, useProject } from '../state/projectStore'
import { FX_PARAMS, type FxSettings } from '../state/sound'
import { Knob } from './Knob'
import './sound.css'

type FxKey = keyof FxSettings

const SECTIONS: { title: string; keys: FxKey[] }[] = [
  { title: 'DELAY', keys: ['delaySteps', 'delayFeedback', 'delayTone'] },
  { title: 'REVERB', keys: ['reverbDecay', 'reverbTone'] },
]

export function EffectsPanel() {
  const fx = useProject((p) => p.fx)
  const set = (key: FxKey, v: number) => projectStore.set((p) => ({ ...p, fx: { ...p.fx, [key]: v } }))
  return (
    <div className="snd">
      <div className="snd-sections">
        {SECTIONS.map((s) => (
          <section key={s.title} className="snd-section">
            <h3>{s.title}</h3>
            <div className="snd-knobs">
              {s.keys.map((key) => (
                <Knob key={key} spec={FX_PARAMS[key]} value={fx[key]} auto={{ trackId: null, key: `fx.${key}` }} onChange={(v) => set(key, v)} />
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="hint">Each track's DLY and REV knobs (Sound window) set how much goes in.</p>
    </div>
  )
}
