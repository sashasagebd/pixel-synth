/**
 * The Mixer window (Milestone 11): a channel strip per track (pan, delay and
 * reverb sends, fader in dB, tall meter, clip light, mute, solo) and a MASTER
 * strip. The same track data as the Tracks and Sound windows, shown as a desk.
 * Strips keep their width; a narrow window scrolls sideways.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../app/context'
import type { MeterReading } from '../audio/engine'
import { formatDb, PAN } from '../state/mix'
import { DEFAULT_VOLUME, type Track } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { EQ_PARAMS, type Eq, SEND_PARAMS, type Sends } from '../state/sound'
import { setTrackVolume, toggleMute, toggleSolo } from '../state/tracks'
import { Fader } from './Fader'
import { Knob } from './Knob'
import { Meter, type MeterSource } from './Meter'
import './mixer.css'
import './sound.css' // knobs

const CLIP = 0.999 // a peak at full scale

/** Lights on a peak at full scale and stays lit until clicked (errors stay). */
function ClipLight({ source }: { source: MeterSource | null }) {
  const [clipped, setClipped] = useState(false)
  useEffect(() => {
    if (!source || clipped) return
    return source((r: MeterReading) => {
      if (r.peak >= CLIP) setClipped(true)
    })
  }, [source, clipped])
  return (
    <button
      className={`mix-clip${clipped ? ' on' : ''}`}
      title={clipped ? 'This went over full scale and may distort. Turn it down, then click to clear.' : 'Lights up if this ever goes over full scale'}
      onClick={() => setClipped(false)}
    >
      CLIP
    </button>
  )
}

function Strip({ track: t }: { track: Track }) {
  const { engine } = useApp()
  const meter = useMemo(() => (engine ? (l: (r: MeterReading) => void) => engine.tracks.onMeter(t.id, l) : null), [engine, t.id])
  const set = projectStore.set
  const update = (patch: Partial<Track>) => projectStore.updateTrack(t.id, (x) => ({ ...x, ...patch }) as Track)
  const setSend = (key: keyof Sends, v: number) => update({ sends: { ...t.sends, [key]: v } })
  const eqKnob = (key: keyof Eq) => <Knob spec={EQ_PARAMS[key]} value={t.eq[key]} auto={{ trackId: t.id, key: `eq.${key}` }} onChange={(v) => update({ eq: { ...t.eq, [key]: v } })} />

  return (
    <div className="mix-strip" style={{ ['--snd-color' as string]: `var(--px-track-${t.color})` }}>
      <div className="mix-name" title={t.name}>
        {t.name}
      </div>
      <div className="mix-eq" role="group" aria-label={`${t.name} EQ`}>
        {eqKnob('high')}
        {eqKnob('low')}
        {eqKnob('mid')}
        {eqKnob('midFreq')}
      </div>
      <Knob spec={PAN} value={t.pan} auto={{ trackId: t.id, key: 'pan' }} onChange={(pan) => update({ pan })} />
      <div className="mix-sends">
        <Knob spec={SEND_PARAMS.delay} value={t.sends.delay} auto={{ trackId: t.id, key: 'send.delay' }} onChange={(v) => setSend('delay', v)} />
        <Knob spec={SEND_PARAMS.reverb} value={t.sends.reverb} auto={{ trackId: t.id, key: 'send.reverb' }} onChange={(v) => setSend('reverb', v)} />
      </div>
      <div className="mix-level">
        <Fader value={t.volume} auto={{ trackId: t.id, key: 'volume' }} defaultValue={DEFAULT_VOLUME} label={`${t.name} level`} onChange={(v) => set((p) => setTrackVolume(p, t.id, v))} />
        <span className="mix-meter">
          <Meter source={meter} label={`${t.name} meter`} />
        </span>
      </div>
      <div className="mix-db">{formatDb(t.volume)}</div>
      <ClipLight source={meter} />
      <div className="mix-ms">
        <button className="seq-btn trk-toggle" aria-pressed={t.muted} title="Mute" onClick={() => set((p) => toggleMute(p, t.id))}>
          M
        </button>
        <button className="seq-btn trk-toggle solo" aria-pressed={t.solo} title="Solo" onClick={() => set((p) => toggleSolo(p, t.id))}>
          S
        </button>
      </div>
    </div>
  )
}

const LIMIT_SHOWN = 1.06 // light up from about 0.5 dB of turn-down
const LIMIT_HOLD_MS = 150

/** LIMIT: the master limiter's switch; it lights up while the limiter is turning the mix down. */
function LimitSwitch() {
  const { engine } = useApp()
  const on = useProject((p) => p.limiter)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!engine) return
    let timer = 0
    const off = engine.onLimit((r) => {
      if (r < LIMIT_SHOWN) return
      ref.current?.classList.add('limiting')
      clearTimeout(timer)
      timer = window.setTimeout(() => ref.current?.classList.remove('limiting'), LIMIT_HOLD_MS)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [engine])
  return (
    <button
      ref={ref}
      className="seq-btn mix-limit"
      aria-pressed={on}
      title={on ? 'Limiter on: peaks that would go over the top are turned down (lights up while it works). Click to turn off.' : 'Limiter off: the mix can clip. Click to turn on.'}
      onClick={() => projectStore.set((p) => ({ ...p, limiter: !p.limiter }))}
    >
      LIMIT
    </button>
  )
}

function MasterStrip() {
  const { engine } = useApp()
  const master = useProject((p) => p.master)
  const meter = useMemo(() => (engine ? engine.onMasterMeter.bind(engine) : null), [engine])
  return (
    <div className="mix-strip mix-master">
      <div className="mix-name">MASTER</div>
      <LimitSwitch />
      <div className="mix-level">
        <Fader value={master} auto={{ trackId: null, key: 'master' }} defaultValue={DEFAULT_VOLUME} label="Master level" onChange={(v) => projectStore.set((p) => ({ ...p, master: v }))} />
        <span className="mix-meter">
          <Meter source={meter} label="Master meter" />
        </span>
      </div>
      <div className="mix-db">{formatDb(master)}</div>
      <ClipLight source={meter} />
    </div>
  )
}

export function MixerPanel() {
  const tracks = useProject((p) => p.tracks)
  return (
    <div className="mix">
      {tracks.map((t) => (
        <Strip key={t.id} track={t} />
      ))}
      <MasterStrip />
    </div>
  )
}
