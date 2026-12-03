/**
 * The CLICK switch (Milestone 15): saved per browser, not in the project,
 * like the window layout and theme.
 */
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'px-click'
let on = localStorage.getItem(STORAGE_KEY) === '1'
const listeners = new Set<() => void>()

export const clickPref = {
  get: () => on,
  set(v: boolean) {
    on = v
    try {
      localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
    } catch {
      // storage unavailable: the switch still works for this visit
    }
    for (const l of listeners) l()
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

export const useClick = () => useSyncExternalStore(clickPref.subscribe, clickPref.get)
