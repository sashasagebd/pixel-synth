/**
 * MIDI knob learn (Milestone 22): links from hardware controls (a CC on a
 * channel) to settings. Saved per browser, since they belong to the
 * hardware, not to a song. A link on a track setting follows the keyboard
 * track (`trackId: 'keys'`), so a few hardware knobs serve every track and
 * every project; MASTER and effect settings stay fixed (`trackId: null`).
 *
 * Right-click a knob, LEARN, then move a hardware control: the next CC that
 * arrives is linked (replacing what that control or that setting had).
 */

import { useSyncExternalStore } from 'react'

export type LearnTarget = { trackId: 'keys' | null; key: string }
export type MidiLink = { channel: number; cc: number; target: LearnTarget }

const STORAGE_KEY = 'px-midi-learn'

/** The learn target for a control's setting (a track's or MASTER's): track settings follow the keyboard track. */
export const learnTargetOf = (ref: { trackId: string | null; key: string }): LearnTarget => ({ trackId: ref.trackId === null ? null : 'keys', key: ref.key })

const sameTarget = (a: LearnTarget, b: LearnTarget) => a.trackId === b.trackId && a.key === b.key

/** Pure: adds a link, replacing any other link on the same control or for the same setting. */
export function withLink(links: readonly MidiLink[], link: MidiLink): MidiLink[] {
  return [...links.filter((l) => !(l.channel === link.channel && l.cc === link.cc) && !sameTarget(l.target, link.target)), link]
}

/** Pure: reads stored links, dropping anything malformed. */
export function parseLinks(raw: unknown): MidiLink[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (l): l is MidiLink =>
      !!l &&
      Number.isInteger(l.channel) &&
      l.channel >= 0 &&
      l.channel < 16 &&
      Number.isInteger(l.cc) &&
      l.cc >= 0 &&
      l.cc < 120 &&
      !!l.target &&
      typeof l.target.key === 'string' &&
      (l.target.trackId === 'keys' || l.target.trackId === null),
  )
}

type State = { links: MidiLink[]; learning: LearnTarget | null }

let state: State = { links: load(), learning: null }
const listeners = new Set<() => void>()

function load(): MidiLink[] {
  try {
    return parseLinks(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'))
  } catch {
    return []
  }
}

function update(next: Partial<State>) {
  state = { ...state, ...next }
  if (next.links) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.links))
    } catch {
      // storage unavailable: links last until reload
    }
  }
  listeners.forEach((l) => l())
}

export const midiLearn = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  /** Waits for the next hardware control moved, to link it to `target`. */
  learn(target: LearnTarget) {
    update({ learning: target })
  },
  cancel() {
    if (state.learning) update({ learning: null })
  },
  forget(target: LearnTarget) {
    update({ links: state.links.filter((l) => !sameTarget(l.target, target)) })
  },
  linkFor(target: LearnTarget): MidiLink | undefined {
    return state.links.find((l) => sameTarget(l.target, target))
  },
  /** A control moved: links it if learning (returns null then), else the link it has, if any. */
  control(channel: number, cc: number): MidiLink | null | undefined {
    if (state.learning) {
      update({ links: withLink(state.links, { channel, cc, target: state.learning }), learning: null })
      return null
    }
    return state.links.find((l) => l.channel === channel && l.cc === cc)
  },
}

export const isLearning = (s: State, target: LearnTarget) => !!s.learning && sameTarget(s.learning, target)

export function useMidiLearn(): State {
  return useSyncExternalStore(midiLearn.subscribe, midiLearn.get)
}
