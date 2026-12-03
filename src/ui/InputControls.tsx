/**
 * Controls for the live input track (in its Sound window): device, monitor,
 * mono/stereo, level, drive, plus status, latency and safety hints.
 */

import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useApp } from '../app/context'
import { inputDevice, type InputDeviceInfo, listInputDevices } from '../audio/inputDevice'
import type { InputStatus } from '../audio/tracks'
import type { InputTrack } from '../state/project'
import { projectStore, useProject } from '../state/projectStore'
import { silencedBy } from '../state/tracks'
import type { ParamSpec } from '../state/sound'
import { Knob } from './Knob'
import { Meter } from './Meter'
import { TakeControls } from './TakeControls'

const LEVEL: ParamSpec = { label: 'LEVEL', min: 0, max: 2, default: 1, scale: 'linear', format: (v) => `${Math.round(v * 100)}%` }
const DRIVE: ParamSpec = { label: 'DRV', min: 0, max: 1, default: 0, scale: 'linear', format: (v) => `${Math.round(v * 100)}%` }

const ms = (s: number) => `${Math.round(s * 1000)} ms`

/** `children`: more sections (the effect sends) shown beside the input knobs. */
export function InputControls({ track, children }: { track: InputTrack; children?: ReactNode }) {
  const { engine, startAudio } = useApp()
  const [status, setStatus] = useState<InputStatus>({ state: 'off' })
  const [devices, setDevices] = useState<InputDeviceInfo[]>([])
  const [selected, setSelected] = useState(inputDevice.get)
  const blocked = useProject((p) => silencedBy(p, track))
  const update = (patch: Partial<InputTrack>) =>
    projectStore.updateTrack(track.id, (t) => (t.kind === 'input' ? { ...t, ...patch } : t))

  useEffect(() => (engine ? engine.tracks.onInputStatus(track.id, setStatus) : undefined), [engine, track.id])
  useEffect(() => {
    const off = inputDevice.subscribe(() => setSelected(inputDevice.get()))
    return () => void off()
  }, [])

  // Device names appear once input access is allowed, so refresh then and on plug/unplug.
  useEffect(() => {
    const refresh = () => void listInputDevices().then(setDevices).catch(() => setDevices([]))
    refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh)
  }, [status.state])

  const meter = useMemo(() => (engine ? (l: Parameters<typeof engine.tracks.onMeter>[1]) => engine.tracks.onMeter(track.id, l) : null), [engine, track.id])

  // Delay you hear when monitoring: the input's own (if the browser reports it) plus the output's.
  const output = engine ? (engine.ctx.baseLatency ?? 0) + (engine.ctx.outputLatency ?? 0) : 0
  const latency = engine && status.state === 'on' ? output + (status.latency ?? 0) : null
  const inputKnown = status.state === 'on' && status.latency !== null

  return (
    <div className="inp">
      <div className="snd-toolbar">
        {!engine ? (
          <button className="px-button" onClick={() => void startAudio()}>
            START AUDIO TO USE THE INPUT
          </button>
        ) : (
          <label className="snd-preset">
            DEVICE
            <select className="px-select" value={selected} onChange={(e) => inputDevice.set(e.target.value)}>
              {!devices.some((d) => d.id === selected) && <option value={selected}>Default input</option>}
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          className={`seq-btn inp-monitor${track.monitor ? ' on' : ''}`}
          aria-pressed={track.monitor}
          title="Hear the input through the app (with its effects)"
          onClick={() => update({ monitor: !track.monitor })}
        >
          MONITOR {track.monitor ? 'ON' : 'OFF'}
        </button>
        <button
          className="seq-btn"
          aria-pressed={track.stereo}
          title={track.stereo ? 'Stereo: both input channels as they are' : 'Mono: mixed to the centre (best for a guitar or mic on one input)'}
          onClick={() => update({ stereo: !track.stereo })}
        >
          {track.stereo ? 'STEREO' : 'MONO'}
        </button>
        {track.monitor && (
          <span className={`inp-heard${blocked ? ' blocked' : ''}`} role="status">
            {blocked ? `SILENT: ${blocked}` : 'HEARD'}
          </span>
        )}
      </div>

      <div className="inp-level">
        <span className="inp-meter">
          <Meter source={meter} horizontal label="Input level" />
        </span>
        <span className={`inp-status ${status.state}`} role="status">
          {status.state === 'on' && `● ${status.label}`}
          {status.state === 'opening' && 'Opening input...'}
          {status.state === 'error' && status.message}
          {status.state === 'off' && (engine ? '' : 'Audio not started')}
        </span>
      </div>

      {engine && <TakeControls inputOn={status.state === 'on'} />}

      <div className="snd-sections">
        <section className="snd-section">
          <h3>INPUT</h3>
          <div className="snd-knobs">
            <Knob spec={LEVEL} value={track.gain} onChange={(gain) => update({ gain })} />
            <Knob spec={DRIVE} value={track.drive} onChange={(drive) => update({ drive })} />
          </div>
        </section>
        {children}
      </div>

      <ul className="inp-notes">
        {!track.monitor && <li>MONITOR is off: the meter shows your input, but you won't hear it through the app. Turn it on to hear it with effects.</li>}
        <li>REC records what the meter shows (after drive, without delay or reverb). IN TIME counts in one bar, then records exactly the chosen bars.</li>
        <li>Using a mic with speakers? Wear headphones, or it can howl (feedback).</li>
        {latency !== null && (
          <li>
            Delay through the app: {inputKnown ? 'about' : 'at least'} {ms(latency)}
            {latency > 0.02 && ' (noticeable when playing tightly; lower system audio buffers help)'}.
          </li>
        )}
      </ul>
    </div>
  )
}
