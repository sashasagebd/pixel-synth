/**
 * Window types: what each is called, how big it can be, and whether more than
 * one can be open. Data only; the React bodies live in registry.tsx.
 * Sizes are in grid cells (see CELL in layout.ts).
 */

export type WindowType = 'sequencer' | 'piano' | 'sound' | 'tracks' | 'fx' | 'samples' | 'keyboard' | 'meter' | 'midi' | 'song' | 'mixer' | 'settings' | 'about'

export type WindowSpec = {
  title: string
  tag: string // 3-letter label for the collapsed dock and narrow title bars
  /** Track windows (sequencer, synth editor, drum track) set this; global windows don't. */
  multi: boolean
  min: { w: number; h: number }
  size: { w: number; h: number } // default size when opened
}

export const WINDOW_SPECS: Record<WindowType, WindowSpec> = {
  sequencer: { title: 'Sequencer', tag: 'SEQ', multi: true, min: { w: 48, h: 32 }, size: { w: 72, h: 46 } },
  piano: { title: 'Piano roll', tag: 'PNO', multi: true, min: { w: 48, h: 30 }, size: { w: 100, h: 56 } },
  sound: { title: 'Sound', tag: 'SND', multi: true, min: { w: 40, h: 20 }, size: { w: 104, h: 43 } },
  tracks: { title: 'Tracks', tag: 'TRK', multi: false, min: { w: 60, h: 16 }, size: { w: 84, h: 26 } },
  fx: { title: 'Effects', tag: 'FX', multi: false, min: { w: 44, h: 18 }, size: { w: 60, h: 28 } },
  samples: { title: 'Samples', tag: 'SMP', multi: false, min: { w: 52, h: 18 }, size: { w: 80, h: 30 } },
  keyboard: { title: 'Keyboard', tag: 'KEY', multi: false, min: { w: 28, h: 14 }, size: { w: 72, h: 22 } },
  meter: { title: 'Master', tag: 'MTR', multi: false, min: { w: 13, h: 14 }, size: { w: 13, h: 22 } },
  song: { title: 'Song', tag: 'SNG', multi: false, min: { w: 40, h: 16 }, size: { w: 110, h: 34 } },
  mixer: { title: 'Mixer', tag: 'MIX', multi: false, min: { w: 30, h: 48 }, size: { w: 96, h: 74 } },
  midi: { title: 'MIDI', tag: 'MID', multi: false, min: { w: 30, h: 11 }, size: { w: 48, h: 13 } },
  settings: { title: 'Settings', tag: 'SET', multi: false, min: { w: 36, h: 24 }, size: { w: 52, h: 44 } },
  about: { title: 'About', tag: 'ABT', multi: false, min: { w: 36, h: 20 }, size: { w: 60, h: 44 } },
}

export const WINDOW_TYPES = Object.keys(WINDOW_SPECS) as WindowType[]

/** Most windows open at once, on the grid and in panels together. Parked windows don't count. */
export const MAX_OPEN_WINDOWS = 12
