/**
 * Mixer maths (Milestone 11): levels as decibels and the fader's travel.
 * Pure, so it's tested on its own. Levels are stored as gain 0..1, where 1 is
 * 0 dB (the track as loud as it is; faders never boost).
 */

import type { ParamSpec } from './sound.ts'

/** Faders below this read as silence (-inf). */
export const FADER_FLOOR_DB = -60
/** Where the dB marks sit along the fader. */
export const FADER_MARKS = [0, -6, -12, -24, -48] as const

export const gainToDb = (g: number): number => (g > 0 ? 20 * Math.log10(g) : -Infinity)
export const dbToGain = (db: number): number => (db === -Infinity ? 0 : 10 ** (db / 20))

/**
 * Fader position (0 = bottom, 1 = top) for a gain. Decibels are spread evenly
 * from 0 dB at the top down to the floor just above the bottom, so the range
 * where mixing happens gets most of the travel; the very bottom is silence.
 */
export function gainToFader(g: number): number {
  const db = gainToDb(g)
  if (db <= FADER_FLOOR_DB) return 0
  return Math.min(1, 0.05 + 0.95 * (1 - db / FADER_FLOOR_DB))
}

export function faderToGain(pos: number): number {
  if (pos <= 0.05) return 0
  const db = FADER_FLOOR_DB * (1 - (Math.min(1, pos) - 0.05) / 0.95)
  return Math.min(1, dbToGain(db))
}

/** "-6.0", "0.0", "-INF" for a gain. */
export function formatDb(g: number): string {
  const db = gainToDb(g)
  if (db <= FADER_FLOOR_DB) return '-INF'
  return db.toFixed(1)
}

export const PAN: ParamSpec = {
  label: 'PAN',
  min: -1,
  max: 1,
  default: 0,
  scale: 'linear',
  format: (v) => (Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`),
}

/**
 * Left and right gains for a pan position (-1..1). Centre is unity on both
 * sides (as loud as the track was before it could be panned); panning keeps
 * the power constant for mono tracks, so a hard-panned side is +3 dB.
 */
export function panGains(pan: number): { left: number; right: number } {
  const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4
  return { left: Math.SQRT2 * Math.cos(angle), right: Math.SQRT2 * Math.sin(angle) }
}
