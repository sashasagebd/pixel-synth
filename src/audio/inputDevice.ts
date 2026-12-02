/**
 * Which audio input device to use, saved per browser (devices differ between
 * computers, so it isn't part of the project), plus the device list.
 */

const STORAGE_KEY = 'px-input-device'
const DEFAULT = 'default'

type Listener = () => void
const listeners = new Set<Listener>()
let selected = localStorage.getItem(STORAGE_KEY) ?? DEFAULT

export const inputDevice = {
  get: () => selected,
  set(id: string) {
    if (id === selected) return
    selected = id
    localStorage.setItem(STORAGE_KEY, id)
    listeners.forEach((l) => l())
  },
  subscribe(l: Listener) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

export type InputDeviceInfo = { id: string; label: string }

/** Audio inputs. Labels are only available once the user has allowed input access. */
export async function listInputDevices(): Promise<InputDeviceInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices()
  return all
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ id: d.deviceId || DEFAULT, label: d.label || `Input ${i + 1}` }))
}
