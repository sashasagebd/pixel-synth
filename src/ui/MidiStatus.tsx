import { useEffect, useRef, useState } from 'react'
import { ALL_INPUTS, type MidiDevice, type MidiInput } from '../midi/midi'

type Props = {
  midi: MidiInput | null
  error: string | null
}

/** Device picker plus an activity light, shown in the MIDI window. */
export function MidiStatus({ midi, error }: Props) {
  if (error) return <span className="midi-error" role="status">{error}</span>
  // Asked but not answered yet (Firefox asks with its own dialog, about a small site permission add-on).
  if (!midi) return <span className="hint">Waiting for MIDI access: allow it when the browser asks.</span>
  return <MidiPicker midi={midi} />
}

function MidiPicker({ midi }: { midi: MidiInput }) {
  const [devices, setDevices] = useState<MidiDevice[]>(() => midi.devices())
  const [selected, setSelected] = useState(() => midi.selectedId)
  const lightRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const offDevices = midi.subscribeDevices(setDevices)

    // Flash the light without re-rendering React on every message.
    let timer = 0
    const offEvents = midi.subscribe(() => {
      lightRef.current?.classList.add('on')
      clearTimeout(timer)
      timer = window.setTimeout(() => lightRef.current?.classList.remove('on'), 80)
    })
    return () => {
      offDevices()
      offEvents()
      clearTimeout(timer)
    }
  }, [midi])

  const selectedMissing = selected !== ALL_INPUTS && !devices.some((d) => d.id === selected)

  return (
    <div className="midi-status">
      <span ref={lightRef} className="midi-light" aria-hidden />
      <label>
        INPUT{' '}
        <select
          className="px-select"
          value={selected}
          onChange={(e) => {
            midi.select(e.target.value)
            setSelected(e.target.value)
          }}
        >
          <option value={ALL_INPUTS}>
            {devices.length === 0 ? 'No devices' : `All inputs (${devices.length})`}
          </option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
          {selectedMissing && <option value={selected}>(disconnected)</option>}
        </select>
      </label>
    </div>
  )
}
